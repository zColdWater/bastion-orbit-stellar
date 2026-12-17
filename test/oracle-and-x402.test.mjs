import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDomain,
  hashDomain,
  buildPaymentId,
  fetchShipBastionScore,
  evaluateSecurityPolicy,
} from '../src/shipbastion-oracle.mjs';
import {
  buildStellarPaymentRequired,
  encodePaymentRequired,
  decodeX402Header,
} from '../src/x402-stellar.mjs';

test('normalizeDomain & hashDomain canonicalize URLs consistently', () => {
  assert.equal(normalizeDomain('https://www.ShipBastion.com/path?a=1'), 'shipbastion.com');
  assert.equal(normalizeDomain('shipbastion.com'), 'shipbastion.com');
  const h1 = hashDomain('https://www.shipbastion.com');
  const h2 = hashDomain('shipbastion.com');
  assert.equal(h1.length, 32);
  assert.deepEqual(h1, h2);
});

test('buildPaymentId generates distinct 32-byte nonces across calls', () => {
  const p1 = buildPaymentId('shipbastion.com', 'USDC', 'seed-1');
  const p2 = buildPaymentId('shipbastion.com', 'EURC', 'seed-1');
  assert.equal(p1.length, 32);
  assert.notEqual(p1.toString('hex'), p2.toString('hex'));
});

test('fetchShipBastionScore & evaluateSecurityPolicy enforce score and critical checks', async () => {
  const mockFetchOk = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      domain: 'shipbastion.com',
      checkedAt: '2026-12-17T05:00:00Z',
      overall: { score: 83, grade: 'B' },
      engines: { vibeshield: { ok: true, score: 95, critical: 0, high: 0, secretsLeaked: 0 } },
    }),
  });

  const dossierOk = await fetchShipBastionScore('https://shipbastion.com', { fetch: mockFetchOk });
  assert.equal(dossierOk.effectiveScore, 95);
  assert.equal(dossierOk.criticals, 0);
  assert.equal(evaluateSecurityPolicy(dossierOk, 70).passed, true);

  const mockFetchLeaked = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      domain: 'leaky.example',
      overall: { score: 78, grade: 'C' },
      engines: { vibeshield: { ok: true, score: 78, critical: 0, high: 1, secretsLeaked: 2 } },
    }),
  });

  const dossierLeaked = await fetchShipBastionScore('leaky.example', { fetch: mockFetchLeaked });
  assert.equal(dossierLeaked.criticals, 2);
  assert.equal(evaluateSecurityPolicy(dossierLeaked, 70).passed, false);
});

test('buildStellarPaymentRequired generates multi-stablecoin x402 v2 accepts for USDC, EURC, USDT0', () => {
  const payload = buildStellarPaymentRequired({
    resourceUrl: 'http://127.0.0.1:4320/api/x402/audit-brief?domain=shipbastion.com',
    merchantAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    guardContractId: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM',
    usdCents: 10, // $0.10 = 1_000_000 stroops USD
    assets: [
      { symbol: 'USDC', sacAddress: 'CUSDCSAC...', usdPrice1e7: 10_000_000 },
      { symbol: 'EURC', sacAddress: 'CEURCSAC...', usdPrice1e7: 10_800_000 },
      { symbol: 'USDT0', sacAddress: 'CUSDT0SAC...', usdPrice1e7: 10_000_000 },
    ],
  });

  assert.equal(payload.x402Version, 2);
  assert.equal(payload.accepts.length, 3);
  assert.equal(payload.accepts[0].amount, '1000000'); // 0.10 USDC
  // $0.10 / $1.08 = 0.0925926 EURC -> 925926 stroops (ceil)
  assert.equal(payload.accepts[1].amount, '925926');
  assert.equal(payload.accepts[2].amount, '1000000'); // 0.10 USDT0

  const encoded = encodePaymentRequired(payload);
  const decoded = decodeX402Header(encoded);
  assert.deepEqual(decoded, payload);
});
