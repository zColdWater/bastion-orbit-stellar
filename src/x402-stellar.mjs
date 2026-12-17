import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';

export const STELLAR_TESTNET_CAIP2 = 'stellar:testnet';

/**
 * Encode an x402 v2 PAYMENT-REQUIRED JSON object to base64 header format.
 */
export function encodePaymentRequired(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

/**
 * Decode a base64 x402 PAYMENT-REQUIRED or PAYMENT-SIGNATURE header cleanly.
 */
export function decodeX402Header(headerVal) {
  const raw = String(headerVal || '').trim();
  if (!raw) throw new Error('Missing x402 header');
  if (raw.startsWith('{')) return JSON.parse(raw);
  const decoded = Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(decoded);
}

/**
 * Build a multi-stablecoin x402 v2 PAYMENT-REQUIRED payload for Stellar (USDC, EURC, USDT0).
 */
export function buildStellarPaymentRequired({
  resourceUrl,
  method = 'GET',
  description = 'ShipBastion Guarded Intelligence API settled via Soroban BastionGuard',
  merchantAddress,
  guardContractId,
  usdCents = 5,
  assets,
  network = STELLAR_TESTNET_CAIP2,
}) {
  const baseUsd7 = BigInt(Math.round(usdCents * 100_000)); // $0.01 = 100_000 stroops
  const accepts = assets.map((asset) => {
    const usdPrice1e7 = BigInt(asset.usdPrice1e7 || 10_000_000);
    const rawAmount = (baseUsd7 * 10_000_000n + usdPrice1e7 - 1n) / usdPrice1e7;
    return {
      scheme: 'bastion-guard',
      network,
      asset: asset.sacAddress,
      amount: rawAmount.toString(),
      payTo: merchantAddress,
      maxTimeoutSeconds: 300,
      extra: {
        symbol: asset.symbol,
        usdPrice1e7: usdPrice1e7.toString(),
        guardContractId,
        decimals: 7,
      },
    };
  });

  return {
    x402Version: 2,
    error: 'Payment required',
    resource: {
      url: resourceUrl,
      method,
      description,
      mimeType: 'application/json',
    },
    accepts,
  };
}

function decodeXdrContractEvent(ev) {
  const cidObj = typeof ev.contractId === 'function' ? ev.contractId() : ev.contractId;
  let contractId = null;
  if (cidObj) {
    const rawBytes = cidObj.value ?? cidObj;
    contractId =
      typeof rawBytes === 'string' && rawBytes.startsWith('C')
        ? rawBytes
        : StrKey.encodeContract(Buffer.from(rawBytes));
  }

  const body = typeof ev.body === 'function' ? ev.body() : ev.body;
  const v0 = body?.value ?? (typeof body?.v0 === 'function' ? body.v0() : body?.v0);
  if (!v0) return null;

  const rawTopics = typeof v0.topics === 'function' ? v0.topics() : v0.topics || [];
  const rawData = typeof v0.data === 'function' ? v0.data() : v0.data;
  const topics = rawTopics.map((t) => scValToNative(t));
  const data = rawData ? scValToNative(rawData) : null;
  return { contractId, topics, data };
}

function toHexString(val) {
  if (typeof val === 'string') return val.toLowerCase();
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return Buffer.from(val).toString('hex').toLowerCase();
  }
  return '';
}

/**
 * Parse PolicySettledEvent records from a Soroban getTransaction response.
 * Handles both live Protocol 30 tx.events.contractEventsXdr and TransactionMeta V3/V4 XDR.
 */
export function extractPolicySettledFromTx(txResponse, expectedContractId) {
  if (!txResponse || txResponse.status !== 'SUCCESS') {
    throw new Error(`Transaction did not succeed: status=${txResponse?.status || 'UNKNOWN'}`);
  }

  const normalizedEvents = [];

  // 1. Live SDK v17 Protocol 30 contractEventsXdr (arrays of xdr.ContractEvent)
  const ceGroups = txResponse.events?.contractEventsXdr;
  if (Array.isArray(ceGroups)) {
    for (const group of ceGroups) {
      const list = Array.isArray(group) ? group : [group];
      for (const ev of list) {
        try {
          const decoded = decodeXdrContractEvent(ev);
          if (decoded) normalizedEvents.push(decoded);
        } catch {
          // ignore malformed frames
        }
      }
    }
  }

  // 2. Fallback: raw TransactionMeta XDR (V3 or V4)
  if (normalizedEvents.length === 0 && txResponse.resultMetaXdr) {
    const parsedMeta =
      typeof txResponse.resultMetaXdr === 'string'
        ? xdr.TransactionMeta.fromXDR(txResponse.resultMetaXdr, 'base64')
        : txResponse.resultMetaXdr;

    const arm = parsedMeta.value;
    const rawEvents = arm?.sorobanMeta?.events || arm?.events || [];
    for (const ev of rawEvents) {
      try {
        const decoded = decodeXdrContractEvent(ev);
        if (decoded) normalizedEvents.push(decoded);
      } catch {
        // ignore non-contract diagnostic frames
      }
    }
  }

  const returnVal = txResponse.returnValue
    ? (() => {
        try {
          return scValToNative(txResponse.returnValue);
        } catch {
          return null;
        }
      })()
    : null;

  for (const ev of normalizedEvents) {
    if (expectedContractId && ev.contractId && ev.contractId !== expectedContractId) {
      continue;
    }
    const topicStr = ev.topics.map((t) => String(t)).join(':');
    const isMatchName = topicStr.includes('policy_settled') || topicStr.includes('PolicySettled');
    const dataObj = ev.data && typeof ev.data === 'object' ? ev.data : null;
    if (isMatchName || (dataObj && 'payment_id' in dataObj && 'usd_value_1e7' in dataObj)) {
      return {
        matched: true,
        expectedContractId,
        agent: ev.topics[1] ? String(ev.topics[1]) : null,
        asset: ev.topics[2] ? String(ev.topics[2]) : null,
        merchant: ev.topics[3] ? String(ev.topics[3]) : null,
        paymentIdHex: toHexString(dataObj.payment_id),
        domainHashHex: toHexString(dataObj.domain_hash),
        amount: String(dataObj.amount ?? ''),
        usdValue1e7: String(dataObj.usd_value_1e7 ?? returnVal ?? ''),
        securityScore: Number(dataObj.security_score ?? 0),
        ledger: txResponse.ledger,
      };
    }
  }

  throw new Error('No PolicySettledEvent found in transaction events');
}
