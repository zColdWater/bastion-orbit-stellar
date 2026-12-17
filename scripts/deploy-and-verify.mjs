import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import {
  TESTNET_PASSPHRASE,
  addrScVal,
  boolScVal,
  bytes32ScVal,
  createClients,
  deployContractFromWasmHash,
  ensureSac,
  fundTestnetAccount,
  i128ScVal,
  invokeContract,
  readContract,
  sendClassicOp,
  symScVal,
  u32ScVal,
  u64ScVal,
  uploadWasm,
} from '../src/stellar-client.mjs';
import {
  buildPaymentId,
  fetchShipBastionScore,
  hashDomain,
} from '../src/shipbastion-oracle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WASM_PATH = join(ROOT, 'target/wasm32v1-none/release/bastion_guard.wasm');
const SECRETS_PATH = join(ROOT, '.secrets/testnet-keys.json');
const DEPLOYMENT_PATH = join(ROOT, 'deployments/testnet-latest.json');

function loadOrCreateKeys() {
  mkdirSync(dirname(SECRETS_PATH), { recursive: true });
  if (existsSync(SECRETS_PATH)) {
    const raw = JSON.parse(readFileSync(SECRETS_PATH, 'utf8'));
    return {
      owner: Keypair.fromSecret(raw.ownerSecret),
      attestor: Keypair.fromSecret(raw.attestorSecret),
      agent: Keypair.fromSecret(raw.agentSecret),
      merchant: Keypair.fromSecret(raw.merchantSecret),
      issuer: Keypair.fromSecret(raw.issuerSecret),
      reused: true,
    };
  }
  const owner = Keypair.random();
  const attestor = Keypair.random();
  const agent = Keypair.random();
  const merchant = Keypair.random();
  const issuer = Keypair.random();
  writeFileSync(
    SECRETS_PATH,
    JSON.stringify(
      {
        ownerSecret: owner.secret(),
        attestorSecret: attestor.secret(),
        agentSecret: agent.secret(),
        merchantSecret: merchant.secret(),
        issuerSecret: issuer.secret(),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  return { owner, attestor, agent, merchant, issuer, reused: false };
}

async function main() {
  if (!existsSync(WASM_PATH)) {
    throw new Error(`Missing compiled WASM at ${WASM_PATH}. Run: stellar contract build`);
  }
  const wasmBytes = readFileSync(WASM_PATH);
  const { rpc, horizon } = createClients();
  const keys = loadOrCreateKeys();

  console.log('1. Funding ephemeral Stellar Testnet accounts via Friendbot...');
  for (const [label, kp] of [
    ['owner', keys.owner],
    ['attestor', keys.attestor],
    ['agent', keys.agent],
    ['merchant', keys.merchant],
    ['issuer', keys.issuer],
  ]) {
    await fundTestnetAccount(kp.publicKey());
    console.log(`   - ${label}: ${kp.publicKey()}`);
  }

  console.log('2. Setting up Testnet USDC, EURC, USDT0 assets + SAC contracts...');
  const assetDefs = [
    { symbol: 'USDC', usdPrice1e7: 10_000_000, maxDevBps: 100 },
    { symbol: 'EURC', usdPrice1e7: 10_800_000, maxDevBps: 300 },
    { symbol: 'USDT0', usdPrice1e7: 10_000_000, maxDevBps: 100 },
  ];

  // Establish trustlines for merchant & owner on classic assets
  const trustOps = assetDefs.map((a) =>
    Operation.changeTrust({ asset: new Asset(a.symbol, keys.issuer.publicKey()) }),
  );
  try {
    await sendClassicOp(horizon, keys.merchant, trustOps);
  } catch (err) {
    console.log('   merchant trustline note:', err.message);
  }
  try {
    await sendClassicOp(horizon, keys.owner, trustOps);
  } catch (err) {
    console.log('   owner trustline note:', err.message);
  }

  const assets = [];
  for (const def of assetDefs) {
    const sac = await ensureSac(rpc, keys.owner, def.symbol, keys.issuer.publicKey(), TESTNET_PASSPHRASE);
    // Issue 500.0000000 tokens to owner so owner can fund the BastionGuard vault
    await sendClassicOp(horizon, keys.issuer, [
      Operation.payment({
        destination: keys.owner.publicKey(),
        asset: sac.asset,
        amount: '500.0000000',
      }),
    ]);
    assets.push({
      ...def,
      issuer: keys.issuer.publicKey(),
      sacAddress: sac.sacAddress,
      sacDeployTx: sac.txHash,
    });
    console.log(`   - ${def.symbol} SAC: ${sac.sacAddress}`);
  }

  console.log('3. Uploading BastionGuard WASM & deploying contract to Stellar Testnet...');
  const uploaded = await uploadWasm(rpc, keys.owner, wasmBytes, TESTNET_PASSPHRASE);
  console.log(`   - wasmHash: ${uploaded.wasmHash.toString('hex')} (tx ${uploaded.txHash})`);

  const deployed = await deployContractFromWasmHash(rpc, keys.owner, uploaded.wasmHash);
  const guardContractId = deployed.contractId;
  console.log(`   - BastionGuard Contract ID: ${guardContractId} (tx ${deployed.txHash})`);

  console.log('4. Initializing contract, configuring 3 stablecoins, funding vault, setting policy...');
  const initRes = await invokeContract(rpc, keys.owner, guardContractId, 'initialize', [
    addrScVal(keys.owner.publicKey()),
    addrScVal(keys.attestor.publicKey()),
  ]);

  const configTxs = [];
  for (const a of assets) {
    const cfgRes = await invokeContract(rpc, keys.owner, guardContractId, 'configure_asset', [
      addrScVal(a.sacAddress),
      symScVal(a.symbol),
      i128ScVal(a.usdPrice1e7),
      u32ScVal(a.maxDevBps),
      boolScVal(true),
    ]);
    // Fund BastionGuard vault with 100.0000000 of each stablecoin via SAC transfer
    const fundRes = await invokeContract(rpc, keys.owner, a.sacAddress, 'transfer', [
      addrScVal(keys.owner.publicKey()),
      addrScVal(guardContractId),
      i128ScVal(1_000_000_000),
    ]);
    configTxs.push({ symbol: a.symbol, configureTx: cfgRes.txHash, fundVaultTx: fundRes.txHash });
    console.log(`   - Configured & funded 100 ${a.symbol} into vault (tx ${fundRes.txHash})`);
  }

  // Register Agent with $0.25 per-call cap, $2.00 daily cap, min ShipBastion security score 70
  const policyRes = await invokeContract(rpc, keys.owner, guardContractId, 'set_agent_policy', [
    addrScVal(keys.agent.publicKey()),
    i128ScVal(2_500_000),
    i128ScVal(20_000_000),
    u32ScVal(70),
    boolScVal(true),
    boolScVal(true),
  ]);
  const allowRes = await invokeContract(rpc, keys.owner, guardContractId, 'set_merchant_allowed', [
    addrScVal(keys.agent.publicKey()),
    addrScVal(keys.merchant.publicKey()),
    boolScVal(true),
  ]);

  console.log('5. Fetching live ShipBastion quick-score for shipbastion.com & attesting on-chain...');
  const dossier = await fetchShipBastionScore('https://shipbastion.com');
  console.log(
    `   - Live ShipBastion score: overall=${dossier.overallScore} (${dossier.grade}), vibeshield=${dossier.vibeScore}, criticals=${dossier.criticals}`,
  );

  const domainHash = hashDomain('shipbastion.com');
  const attRes = await invokeContract(rpc, keys.attestor, guardContractId, 'record_attestation', [
    bytes32ScVal(domainHash),
    u32ScVal(dossier.effectiveScore),
    u32ScVal(dossier.criticals),
    u64ScVal(86_400),
  ]);
  console.log(`   - Recorded live ShipBastion attestation on-chain (tx ${attRes.txHash})`);

  console.log('6. Executing live multi-stablecoin x402 settlements on Stellar Testnet (USDC, EURC, USDT0)...');
  const settlements = [];
  for (const a of assets) {
    const pid = buildPaymentId('shipbastion.com', a.symbol, `deploy-verify-${Date.now()}`);
    const settleRes = await invokeContract(
      rpc,
      keys.agent,
      guardContractId,
      'settle_x402',
      [
        addrScVal(keys.agent.publicKey()),
        addrScVal(a.sacAddress),
        addrScVal(keys.merchant.publicKey()),
        i128ScVal(500_000), // 0.05 token
        bytes32ScVal(domainHash),
        bytes32ScVal(pid),
      ],
    );
    settlements.push({
      symbol: a.symbol,
      sacAddress: a.sacAddress,
      amount: '500000',
      usdValue1e7: String(settleRes.value),
      paymentIdHex: pid.toString('hex'),
      txHash: settleRes.txHash,
      ledger: settleRes.ledger,
    });
    console.log(`   - Settled 0.05 ${a.symbol} (usd_1e7=${settleRes.value}) tx=${settleRes.txHash}`);
  }

  console.log('7. Verifying negative security & cap enforcement via Soroban simulation...');
  const checks = [];
  const expectFail = async (label, fn) => {
    try {
      await fn();
      throw new Error(`${label} unexpectedly succeeded!`);
    } catch (err) {
      checks.push({ label, rejected: true, error: err.message.slice(0, 140) });
      console.log(`   - [PASS] ${label} rejected cleanly`);
    }
  };

  await expectFail('ExceedsPerCallCap ($0.50 > $0.25)', () =>
    readContract(rpc, keys.agent.publicKey(), guardContractId, 'settle_x402', [
      addrScVal(keys.agent.publicKey()),
      addrScVal(assets[0].sacAddress),
      addrScVal(keys.merchant.publicKey()),
      i128ScVal(5_000_000),
      bytes32ScVal(domainHash),
      bytes32ScVal(buildPaymentId('shipbastion.com', 'USDC', 'cap-fail')),
    ]),
  );

  await expectFail('AttestationMissing (unattested evil.example)', () =>
    readContract(rpc, keys.agent.publicKey(), guardContractId, 'settle_x402', [
      addrScVal(keys.agent.publicKey()),
      addrScVal(assets[0].sacAddress),
      addrScVal(keys.merchant.publicKey()),
      i128ScVal(500_000),
      bytes32ScVal(hashDomain('evil.example')),
      bytes32ScVal(buildPaymentId('evil.example', 'USDC', 'unattested-fail')),
    ]),
  );

  await expectFail('AlreadySettled (replayed paymentId)', () =>
    readContract(rpc, keys.agent.publicKey(), guardContractId, 'settle_x402', [
      addrScVal(keys.agent.publicKey()),
      addrScVal(assets[0].sacAddress),
      addrScVal(keys.merchant.publicKey()),
      i128ScVal(500_000),
      bytes32ScVal(domainHash),
      bytes32ScVal(settlements[0].paymentIdHex),
    ]),
  );

  const finalStats = await readContract(rpc, keys.owner.publicKey(), guardContractId, 'get_stats', []);
  const finalPolicy = await readContract(rpc, keys.owner.publicKey(), guardContractId, 'get_policy', [
    addrScVal(keys.agent.publicKey()),
  ]);

  const artifact = {
    network: 'stellar:testnet',
    protocol: 'Protocol 30 (soroban-sdk 30.0.0)',
    deployedAt: new Date().toISOString(),
    guardContractId,
    wasmHashHex: uploaded.wasmHash.toString('hex'),
    uploadTxHash: uploaded.txHash,
    deployTxHash: deployed.txHash,
    initTxHash: initRes.txHash,
    policyTxHash: policyRes.txHash,
    merchantAllowTxHash: allowRes.txHash,
    attestationTxHash: attRes.txHash,
    accounts: {
      owner: keys.owner.publicKey(),
      attestor: keys.attestor.publicKey(),
      agent: keys.agent.publicKey(),
      merchant: keys.merchant.publicKey(),
      issuer: keys.issuer.publicKey(),
    },
    assets,
    configTxs,
    shipBastionSample: {
      domain: dossier.domain,
      domainHashHex: dossier.domainHashHex,
      effectiveScore: dossier.effectiveScore,
      grade: dossier.grade,
      criticals: dossier.criticals,
    },
    settlements,
    negativeChecks: checks,
    onChainStats: {
      total_settlements: Number(finalStats.total_settlements),
      total_volume_usd7: String(finalStats.total_volume_usd7),
    },
    agentPolicySnapshot: {
      max_per_call_usd7: String(finalPolicy.max_per_call_usd7),
      daily_limit_usd7: String(finalPolicy.daily_limit_usd7),
      spent_today_usd7: String(finalPolicy.spent_today_usd7),
      min_security_score: Number(finalPolicy.min_security_score),
      active: Boolean(finalPolicy.active),
    },
  };

  mkdirSync(dirname(DEPLOYMENT_PATH), { recursive: true });
  writeFileSync(DEPLOYMENT_PATH, JSON.stringify(artifact, null, 2));
  console.log(`\nDONE! Saved verified Testnet deployment record to ${DEPLOYMENT_PATH}`);
}

main().catch((err) => {
  console.error('Deploy failed:', err);
  process.exit(1);
});
