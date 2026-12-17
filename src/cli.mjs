import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@stellar/stellar-sdk';
import {
  TESTNET_PASSPHRASE,
  addrScVal,
  bytes32ScVal,
  createClients,
  i128ScVal,
  invokeContract,
  readContract,
  u32ScVal,
  u64ScVal,
} from './stellar-client.mjs';
import {
  buildPaymentId,
  evaluateSecurityPolicy,
  fetchShipBastionScore,
  hashDomain,
} from './shipbastion-oracle.mjs';
import { decodeX402Header } from './x402-stellar.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadContext() {
  const dep = JSON.parse(readFileSync(join(ROOT, 'deployments/testnet-latest.json'), 'utf8'));
  const keys = JSON.parse(readFileSync(join(ROOT, '.secrets/testnet-keys.json'), 'utf8'));
  return {
    dep,
    agentKp: Keypair.fromSecret(keys.agentSecret),
    attestorKp: Keypair.fromSecret(keys.attestorSecret),
  };
}

/**
 * Execute full autonomous agent x402 payment flow:
 * 1) Probe HTTP 402 multi-stablecoin challenge
 * 2) Run ShipBastion pre-pay security scan
 * 3) Record/verify on-chain attestation on BastionGuard
 * 4) Settle via Soroban BastionGuard.settle_x402 in chosen stablecoin (USDC | EURC | USDT0)
 * 5) Redeem unlocked HTTP 200 payload
 */
export async function executeGuardedPay({ endpoint, assetSymbol = 'EURC', targetDomain = 'shipbastion.com' }) {
  const { dep, agentKp, attestorKp } = loadContext();
  const { rpc } = createClients();

  const initialRes = await fetch(endpoint);
  if (initialRes.status !== 402) {
    throw new Error(`Expected HTTP 402 challenge, got ${initialRes.status}`);
  }
  const reqHeader = initialRes.headers.get('payment-required');
  const challenge = reqHeader ? decodeX402Header(reqHeader) : await initialRes.json();

  const selected = challenge.accepts.find(
    (a) => a.extra?.symbol?.toUpperCase() === assetSymbol.toUpperCase(),
  );
  if (!selected) {
    throw new Error(`Asset ${assetSymbol} not offered in 402 accepts`);
  }

  const dossier = await fetchShipBastionScore(targetDomain);
  const policy = await readContract(
    rpc,
    agentKp.publicKey(),
    dep.guardContractId,
    'get_policy',
    [addrScVal(agentKp.publicKey())],
    TESTNET_PASSPHRASE,
  );
  const minScore = Number(policy?.min_security_score ?? 70);
  const check = evaluateSecurityPolicy(dossier, minScore);
  if (!check.passed) {
    throw new Error(`Pre-pay security gate blocked settlement: ${check.reason}`);
  }

  const domainHash = hashDomain(targetDomain);
  const attTx = await invokeContract(
    rpc,
    attestorKp,
    dep.guardContractId,
    'record_attestation',
    [
      bytes32ScVal(domainHash),
      u32ScVal(dossier.effectiveScore),
      u32ScVal(dossier.criticals),
      u64ScVal(86_400),
    ],
  );

  const paymentId = buildPaymentId(targetDomain, selected.extra.symbol, `${Date.now()}`);
  const paymentIdHex = paymentId.toString('hex');

  const settleTx = await invokeContract(
    rpc,
    agentKp,
    dep.guardContractId,
    'settle_x402',
    [
      addrScVal(agentKp.publicKey()),
      addrScVal(selected.asset),
      addrScVal(selected.payTo),
      i128ScVal(selected.amount),
      bytes32ScVal(domainHash),
      bytes32ScVal(paymentId),
    ],
  );

  const proofHeader = Buffer.from(
    JSON.stringify({
      txHash: settleTx.txHash,
      paymentIdHex,
      network: selected.network,
      asset: selected.asset,
    }),
    'utf8',
  ).toString('base64');

  const unlockedRes = await fetch(endpoint, {
    headers: { 'PAYMENT-SIGNATURE': proofHeader },
  });
  const unlockedBody = await unlockedRes.json();

  return {
    challengeStatus: initialRes.status,
    asset: selected.extra.symbol,
    amount: selected.amount,
    shipBastionScore: dossier.effectiveScore,
    attestationTxHash: attTx.txHash,
    settlementTxHash: settleTx.txHash,
    paymentIdHex,
    unlockedStatus: unlockedRes.status,
    unlockedBody,
    proofHeader,
  };
}

async function main() {
  const [, , cmd, ...args] = process.argv;
  if (cmd === 'check') {
    const target = args[0] || 'shipbastion.com';
    const d = await fetchShipBastionScore(target);
    console.log(JSON.stringify({ dossier: d, policy: evaluateSecurityPolicy(d, 70) }, null, 2));
    return;
  }

  if (cmd === 'pay') {
    const endpoint = args[0] || 'http://127.0.0.1:4320/api/x402/audit-brief?domain=shipbastion.com';
    const assetIdx = args.indexOf('--asset');
    const domainIdx = args.indexOf('--domain');
    const assetSymbol = assetIdx !== -1 ? args[assetIdx + 1] : 'EURC';
    const targetDomain = domainIdx !== -1 ? args[domainIdx + 1] : 'shipbastion.com';
    const res = await executeGuardedPay({ endpoint, assetSymbol, targetDomain });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.log('Usage:\n  node src/cli.mjs check <domain>\n  node src/cli.mjs pay <endpoint> --asset EURC --domain shipbastion.com');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
