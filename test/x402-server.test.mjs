import test from 'node:test';
import assert from 'node:assert/strict';
import { Address, Keypair, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { createBastionServer } from '../src/server.mjs';
import { hashDomain } from '../src/shipbastion-oracle.mjs';
import { decodeX402Header } from '../src/x402-stellar.mjs';

function makeSyntheticPolicySettledMeta({ contractId, agent, asset, merchant, paymentIdBuf, domainHashBuf, amount, usdValue1e7, score }) {
  const contractHash = new xdr.ContractId(Buffer.from(StrKey.decodeContract(contractId)));
  const topic0 = nativeToScVal('policy_settled_event', { type: 'symbol' });
  const topic1 = new Address(agent).toScVal();
  const topic2 = new Address(asset).toScVal();
  const topic3 = new Address(merchant).toScVal();

  const dataMap = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: nativeToScVal('amount', { type: 'symbol' }), val: nativeToScVal(BigInt(amount), { type: 'i128' }) }),
    new xdr.ScMapEntry({ key: nativeToScVal('domain_hash', { type: 'symbol' }), val: nativeToScVal(domainHashBuf, { type: 'bytes' }) }),
    new xdr.ScMapEntry({ key: nativeToScVal('payment_id', { type: 'symbol' }), val: nativeToScVal(paymentIdBuf, { type: 'bytes' }) }),
    new xdr.ScMapEntry({ key: nativeToScVal('security_score', { type: 'symbol' }), val: nativeToScVal(score, { type: 'u32' }) }),
    new xdr.ScMapEntry({ key: nativeToScVal('usd_value_1e7', { type: 'symbol' }), val: nativeToScVal(BigInt(usdValue1e7), { type: 'i128' }) }),
  ]);

  const contractEvent = new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: contractHash,
    type: xdr.ContractEventType.contract,
    body: xdr.ContractEventBody.v0(
      new xdr.ContractEventV0({
        topics: [topic0, topic1, topic2, topic3],
        data: dataMap,
      }),
    ),
  });

  const meta = xdr.TransactionMeta.v3(
    new xdr.TransactionMetaV3({
      ext: xdr.ExtensionPoint.v0(),
      txChangesBefore: [],
      operations: [],
      txChangesAfter: [],
      sorobanMeta: new xdr.SorobanTransactionMeta({
        ext: xdr.SorobanTransactionMetaExt.v0(),
        events: [contractEvent],
        returnValue: nativeToScVal(BigInt(usdValue1e7), { type: 'i128' }),
        diagnosticEvents: [],
      }),
    }),
  );

  return meta.toXDR('base64');
}

test('createBastionServer serves 402 multi-stablecoin challenge, verifies on-chain event, and blocks replay', async () => {
  const owner = Keypair.random().publicKey();
  const agent = Keypair.random().publicKey();
  const merchant = Keypair.random().publicKey();
  const issuer = Keypair.random().publicKey();
  const guardContractId = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM';
  const eurcSac = 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE';

  const paymentIdBuf = Buffer.alloc(32, 0x42);
  const paymentIdHex = paymentIdBuf.toString('hex');
  const domainHashBuf = hashDomain('shipbastion.com');

  const syntheticMetaXdr = makeSyntheticPolicySettledMeta({
    contractId: guardContractId,
    agent,
    asset: eurcSac,
    merchant,
    paymentIdBuf,
    domainHashBuf,
    amount: 500_000,
    usdValue1e7: 540_000,
    score: 95,
  });

  const mockDeployment = {
    network: 'stellar:testnet',
    guardContractId,
    accounts: { owner, agent, merchant, issuer },
    assets: [
      { symbol: 'USDC', sacAddress: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', usdPrice1e7: 10_000_000, maxDevBps: 100 },
      { symbol: 'EURC', sacAddress: eurcSac, usdPrice1e7: 10_800_000, maxDevBps: 300 },
      { symbol: 'USDT0', sacAddress: 'CBN3NCJSMOQWS6HGJS74J66F6D5J3L5P6Y4U7G5E5U5W5M5Z5E5T5A5L', usdPrice1e7: 10_000_000, maxDevBps: 100 },
    ],
  };

  const mockClients = {
    rpc: {
      getTransaction: async (txHash) => ({
        status: 'SUCCESS',
        txHash,
        ledger: 6292500,
        resultMetaXdr: syntheticMetaXdr,
      }),
    },
    horizon: { loadAccount: async () => ({ balances: [] }) },
  };

  // Stub fetch only for ShipBastion quick-score external call while letting local test fetch work
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('api.shipbastion.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          domain: 'shipbastion.com',
          overall: { score: 83, grade: 'B' },
          engines: { vibeshield: { ok: true, score: 95, critical: 0, high: 0, secretsLeaked: 0 } },
        }),
      };
    }
    return realFetch(url, init);
  };

  const server = createBastionServer({ deployment: mockDeployment, clients: mockClients, priceUsdCents: 5 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 0. Dashboard HTML page
    const dash = await realFetch(`${baseUrl}/`);
    assert.equal(dash.status, 200);
    const dashHtml = await dash.text();
    assert.match(dashHtml, /Bastion Orbit/);

    // 1. Health check
    const hRes = await realFetch(`${baseUrl}/health`);
    assert.equal(hRes.status, 200);
    const hJson = await hRes.json();
    assert.deepEqual(hJson.assets, ['USDC', 'EURC', 'USDT0']);

    // 2. Unpaid request -> HTTP 402
    const unpaid = await realFetch(`${baseUrl}/api/x402/audit-brief?domain=shipbastion.com`);
    assert.equal(unpaid.status, 402);
    const reqHdr = unpaid.headers.get('payment-required');
    assert.ok(reqHdr);
    const decoded = decodeX402Header(reqHdr);
    assert.equal(decoded.accepts.length, 3);
    assert.equal(decoded.accepts[1].extra.symbol, 'EURC');

    // 3. Valid proof -> HTTP 200 + PAYMENT-RESPONSE
    const sigHdr = Buffer.from(
      JSON.stringify({ txHash: 'abc123testnet', paymentIdHex, network: 'stellar:testnet', asset: eurcSac }),
      'utf8',
    ).toString('base64');

    const paid = await realFetch(`${baseUrl}/api/x402/audit-brief?domain=shipbastion.com`, {
      headers: { 'PAYMENT-SIGNATURE': sigHdr },
    });
    const paidText = await paid.text();
    assert.equal(paid.status, 200, `Expected 200, got ${paid.status}: ${paidText}`);
    const paidJson = JSON.parse(paidText);
    assert.equal(paidJson.ok, true);
    assert.equal(paidJson.payment.asset, 'EURC');
    assert.equal(paidJson.payment.onChainSecurityScore, 95);
    assert.ok(paid.headers.get('payment-response'));

    // 4. Replay -> HTTP 409
    const replay = await realFetch(`${baseUrl}/api/x402/audit-brief?domain=shipbastion.com`, {
      headers: { 'PAYMENT-SIGNATURE': sigHdr },
    });
    assert.equal(replay.status, 409);
  } finally {
    globalThis.fetch = realFetch;
    await new Promise((r) => server.close(r));
  }
});
