import { createHash, randomBytes } from 'node:crypto';
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { Api, Server as SorobanServer, assembleTransaction } from '@stellar/stellar-sdk/rpc';

export const TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
export const TESTNET_HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const TESTNET_FRIENDBOT_URL = 'https://friendbot.stellar.org';
export const TESTNET_PASSPHRASE = Networks.TESTNET;

export function createClients(opts = {}) {
  const rpcUrl = opts.rpcUrl || TESTNET_RPC_URL;
  const horizonUrl = opts.horizonUrl || TESTNET_HORIZON_URL;
  return {
    rpc: new SorobanServer(rpcUrl),
    horizon: new Horizon.Server(horizonUrl),
    networkPassphrase: opts.networkPassphrase || TESTNET_PASSPHRASE,
  };
}

/**
 * Fund a Stellar Testnet account using Friendbot with brief retry on transient 429/504.
 */
export async function fundTestnetAccount(publicKey, retries = 3) {
  for (let i = 0; i < retries; i++) {
    const res = await fetch(`${TESTNET_FRIENDBOT_URL}/?addr=${encodeURIComponent(publicKey)}`);
    if (res.ok) return await res.json();
    const txt = await res.text();
    if (res.status === 400 && txt.includes('createAccountAlreadyExist')) {
      return { alreadyFunded: true, publicKey };
    }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
  throw new Error(`Friendbot failed for ${publicKey}`);
}

/**
 * Submit a prepared/assembled transaction and poll Soroban RPC until SUCCESS or FAILED.
 */
export async function signSendAndWait(rpc, builtTx, signers, networkPassphrase) {
  const prepared = await rpc.prepareTransaction(builtTx);
  prepared.sign(...signers);

  const sent = await rpc.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    const errMsg = sent.errorResult ? JSON.stringify(sent.errorResult) : JSON.stringify(sent);
    throw new Error(`sendTransaction ERROR: ${errMsg}`);
  }

  for (let attempt = 0; attempt < 40; attempt++) {
    const txRes = await rpc.getTransaction(sent.hash);
    if (txRes.status === Api.GetTransactionStatus.SUCCESS || txRes.status === 'SUCCESS') {
      return { hash: sent.hash, ...txRes };
    }
    if (txRes.status === Api.GetTransactionStatus.FAILED || txRes.status === 'FAILED') {
      throw new Error(`Transaction ${sent.hash} FAILED on-chain: ${txRes.resultXdr || ''}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for tx ${sent.hash}`);
}

/**
 * Classic Horizon transaction helper (e.g., ChangeTrust, issuing classic test USDC/EURC/USDT0).
 */
export async function sendClassicOp(horizon, sourceKeypair, operations, networkPassphrase = TESTNET_PASSPHRASE, extraSigners = []) {
  const account = await horizon.loadAccount(sourceKeypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase,
  });
  for (const op of operations) tx.addOperation(op);
  const built = tx.setTimeout(60).build();
  built.sign(sourceKeypair, ...extraSigners);
  return await horizon.submitTransaction(built);
}

/**
 * Upload a compiled Soroban WASM binary to Testnet and return its 32-byte wasmHash Buffer.
 */
export async function uploadWasm(rpc, deployerKeypair, wasmBytes, networkPassphrase = TESTNET_PASSPHRASE) {
  const account = await rpc.getAccount(deployerKeypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase,
  })
    .addOperation(Operation.uploadContractWasm({ wasm: wasmBytes }))
    .setTimeout(60)
    .build();

  const res = await signSendAndWait(rpc, tx, [deployerKeypair], networkPassphrase);
  const wasmHash = createHash('sha256').update(wasmBytes).digest();
  return { txHash: res.hash, ledger: res.ledger, wasmHash };
}

/**
 * Create a new Soroban contract instance from an uploaded wasmHash.
 */
export async function deployContractFromWasmHash(
  rpc,
  deployerKeypair,
  wasmHash,
  salt = randomBytes(32),
  networkPassphrase = TESTNET_PASSPHRASE,
) {
  const account = await rpc.getAccount(deployerKeypair.publicKey());
  const deployerAddress = new Address(deployerKeypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase,
  })
    .addOperation(
      Operation.createCustomContract({
        address: deployerAddress,
        wasmHash,
        salt,
      }),
    )
    .setTimeout(60)
    .build();

  const res = await signSendAndWait(rpc, tx, [deployerKeypair], networkPassphrase);
  // Extract deployed contract ID from returnValue ScVal
  const retVal = res.returnValue ? scValToNative(res.returnValue) : null;
  let contractId = typeof retVal === 'string' && retVal.startsWith('C') ? retVal : null;
  if (!contractId && res.resultMetaXdr) {
    const meta = xdr.TransactionMeta.fromXDR(res.resultMetaXdr, 'base64');
    const rv = meta.v3?.()?.sorobanMeta?.()?.returnValue?.() || meta.v4?.()?.sorobanMeta?.()?.returnValue?.();
    if (rv) contractId = String(scValToNative(rv));
  }
  return { txHash: res.hash, ledger: res.ledger, contractId };
}

/**
 * Deploy or ensure the Stellar Asset Contract (SAC) for an issued Classic Stellar Asset.
 */
export async function ensureSac(rpc, payerKeypair, assetCode, issuerPublicKey, networkPassphrase = TESTNET_PASSPHRASE) {
  const asset = new Asset(assetCode, issuerPublicKey);
  const sacAddress = asset.contractId(networkPassphrase);
  // Check if SAC contract instance already exists by simulating decimals()
  try {
    await readContract(rpc, payerKeypair.publicKey(), sacAddress, 'decimals', [], networkPassphrase);
    return { asset, sacAddress, txHash: null, alreadyDeployed: true };
  } catch {
    // Deploy SAC
  }

  const account = await rpc.getAccount(payerKeypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 50),
    networkPassphrase,
  })
    .addOperation(Operation.createStellarAssetContract({ asset }))
    .setTimeout(60)
    .build();

  const res = await signSendAndWait(rpc, tx, [payerKeypair], networkPassphrase);
  return { asset, sacAddress, txHash: res.hash, alreadyDeployed: false };
}

/**
 * Invoke any Soroban contract method, signing with all required keypairs.
 */
export async function invokeContract(
  rpc,
  payerKeypair,
  contractId,
  method,
  scValArgs = [],
  extraSigners = [],
  networkPassphrase = TESTNET_PASSPHRASE,
) {
  const account = await rpc.getAccount(payerKeypair.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 50),
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...scValArgs))
    .setTimeout(60)
    .build();

  const signers = [payerKeypair, ...extraSigners];
  const res = await signSendAndWait(rpc, tx, signers, networkPassphrase);
  const value = res.returnValue ? scValToNative(res.returnValue) : null;
  return { txHash: res.hash, ledger: res.ledger, value, raw: res };
}

/**
 * Read-only Soroban contract simulation (0 fees, 0 ledger mutations).
 */
export async function readContract(
  rpc,
  callerPublicKey,
  contractId,
  method,
  scValArgs = [],
  networkPassphrase = TESTNET_PASSPHRASE,
) {
  const account = await rpc.getAccount(callerPublicKey);
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...scValArgs))
    .setTimeout(30)
    .build();

  const sim = await rpc.simulateTransaction(tx);
  if (Api.isSimulationError(sim)) {
    throw new Error(`Simulation error on ${method}: ${sim.error}`);
  }
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

/**
 * Fetch recent Soroban contract events for live telemetry indexing.
 */
export async function fetchGuardEvents(rpc, contractId, startLedger) {
  const health = await rpc.getLatestLedger();
  const minLedger = Math.max(health.sequence - 10_000, startLedger || health.sequence - 5_000);
  const resp = await rpc.getEvents({
    startLedger: minLedger,
    filters: [{ type: 'contract', contractIds: [contractId] }],
    limit: 50,
  });
  return (resp.events || []).map((ev) => ({
    id: ev.id,
    ledger: ev.ledger,
    ledgerClosedAt: ev.ledgerClosedAt,
    txHash: ev.txHash,
    topics: (ev.topic || []).map((t) => {
      try {
        return scValToNative(t);
      } catch {
        return String(t);
      }
    }),
    value: (() => {
      try {
        return scValToNative(ev.value);
      } catch {
        return null;
      }
    })(),
  }));
}

export function addrScVal(addrStr) {
  return new Address(addrStr).toScVal();
}

export function bytes32ScVal(bufOrHex) {
  const buf = typeof bufOrHex === 'string' ? Buffer.from(bufOrHex, 'hex') : Buffer.from(bufOrHex);
  if (buf.length !== 32) throw new Error(`Expected 32 bytes, got ${buf.length}`);
  return nativeToScVal(buf, { type: 'bytes' });
}

export function i128ScVal(n) {
  return nativeToScVal(BigInt(n), { type: 'i128' });
}

export function u32ScVal(n) {
  return nativeToScVal(Number(n), { type: 'u32' });
}

export function u64ScVal(n) {
  return nativeToScVal(BigInt(n), { type: 'u64' });
}

export function symScVal(s) {
  return nativeToScVal(String(s), { type: 'symbol' });
}

export function boolScVal(b) {
  return nativeToScVal(Boolean(b), { type: 'bool' });
}
