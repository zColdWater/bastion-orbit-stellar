import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { decodeContractDataEntryXdr } from '../docs/xdr-lite.mjs';
import { DEPLOYMENT } from '../docs/deployment-data.mjs';
import {
  buildX402Preview,
  normalizeDomain as consoleNormalizeDomain,
  parseQuickScorePayload,
} from '../docs/app.mjs';
import { normalizeDomain as oracleNormalizeDomain } from '../src/shipbastion-oracle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function scMap(entries) {
  return xdr.ScVal.scvMap(
    entries.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v }))
  );
}

test('decodeContractDataEntryXdr decodes ContractInstance, AgentPolicy, Attestation, and AssetConfig XDRs', () => {
  const contractAddr = Address.fromString(DEPLOYMENT.guardContractId).toScAddress();
  const agentAddr = Address.fromString(DEPLOYMENT.accounts.agent).toScAddress();
  const ownerAddr = Address.fromString(DEPLOYMENT.accounts.owner).toScAddress();
  const sacAddr = Address.fromString(DEPLOYMENT.assets[1].sacAddress).toScAddress();
  const wasmHashBuf = Buffer.from(DEPLOYMENT.wasmHashHex, 'hex');

  // 1. ContractInstance with Stats + Paused + Owner
  const instanceVal = xdr.ScVal.scvContractInstance(
    new xdr.ScContractInstance({
      executable: xdr.ContractExecutable.contractExecutableWasm(wasmHashBuf),
      storage: [
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Owner')]),
          val: xdr.ScVal.scvAddress(ownerAddr),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Paused')]),
          val: xdr.ScVal.scvBool(false),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stats')]),
          val: scMap([
            ['total_settlements', nativeToScVal(8n, { type: 'u64' })],
            ['total_volume_usd7', nativeToScVal(4040000n, { type: 'i128' })],
          ]),
        }),
      ],
    })
  );
  const instanceEntry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: contractAddr,
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
      val: instanceVal,
    })
  );
  const decInstance = decodeContractDataEntryXdr(instanceEntry.toXDR('base64'));
  assert.equal(decInstance.key, 'LEDGER_KEY_CONTRACT_INSTANCE');
  assert.equal(decInstance.val.executable.kind, 'wasm');
  assert.equal(decInstance.val.executable.wasmHashHex, DEPLOYMENT.wasmHashHex);
  assert.equal(decInstance.val.storage.Paused, false);
  assert.equal(decInstance.val.storage.Stats.total_settlements, 8n);
  assert.equal(decInstance.val.storage.Stats.total_volume_usd7, 4040000n);
  assert.equal(decInstance.val.storage.Owner.type, 'account');

  // 2. AgentPolicy persistent entry
  const policyEntry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: contractAddr,
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('AgentPolicy'), xdr.ScVal.scvAddress(agentAddr)]),
      durability: xdr.ContractDataDurability.persistent,
      val: scMap([
        ['active', xdr.ScVal.scvBool(true)],
        ['daily_limit_usd7', nativeToScVal(20000000n, { type: 'i128' })],
        ['max_per_call_usd7', nativeToScVal(2500000n, { type: 'i128' })],
        ['min_security_score', xdr.ScVal.scvU32(70)],
        ['require_attestation', xdr.ScVal.scvBool(true)],
        ['spent_today_usd7', nativeToScVal(4040000n, { type: 'i128' })],
        ['window_start', nativeToScVal(1797485389n, { type: 'u64' })],
      ]),
    })
  );
  const decPolicy = decodeContractDataEntryXdr(policyEntry.toXDR('base64'));
  assert.equal(decPolicy.key[0], 'AgentPolicy');
  assert.equal(decPolicy.val.active, true);
  assert.equal(decPolicy.val.max_per_call_usd7, 2500000n);
  assert.equal(decPolicy.val.daily_limit_usd7, 20000000n);
  assert.equal(decPolicy.val.spent_today_usd7, 4040000n);
  assert.equal(decPolicy.val.min_security_score, 70);

  // 3. AssetConfig persistent entry (EURC)
  const assetEntry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: contractAddr,
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('AssetConfig'), xdr.ScVal.scvAddress(sacAddr)]),
      durability: xdr.ContractDataDurability.persistent,
      val: scMap([
        ['enabled', xdr.ScVal.scvBool(true)],
        ['max_dev_bps', xdr.ScVal.scvU32(300)],
        ['symbol', xdr.ScVal.scvSymbol('EURC')],
        ['updated_at', nativeToScVal(1797485369n, { type: 'u64' })],
        ['usd_price_1e7', nativeToScVal(10800000n, { type: 'i128' })],
      ]),
    })
  );
  const decAsset = decodeContractDataEntryXdr(assetEntry.toXDR('base64'));
  assert.equal(decAsset.key[0], 'AssetConfig');
  assert.equal(decAsset.val.symbol, 'EURC');
  assert.equal(decAsset.val.usd_price_1e7, 10800000n);
  assert.equal(decAsset.val.max_dev_bps, 300);
  assert.equal(decAsset.val.enabled, true);

  // 4. Attestation persistent entry (BytesN<32> domain hash)
  const domainHashBuf = Buffer.from(DEPLOYMENT.shipBastionSample.domainHashHex, 'hex');
  const attestEntry = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: contractAddr,
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Attestation'), xdr.ScVal.scvBytes(domainHashBuf)]),
      durability: xdr.ContractDataDurability.persistent,
      val: scMap([
        ['criticals', xdr.ScVal.scvU32(0)],
        ['expires_at', nativeToScVal(1797572254n, { type: 'u64' })],
        ['score', xdr.ScVal.scvU32(95)],
        ['verified_at', nativeToScVal(1797485854n, { type: 'u64' })],
      ]),
    })
  );
  const decAttest = decodeContractDataEntryXdr(attestEntry.toXDR('base64'));
  assert.equal(decAttest.key[0], 'Attestation');
  assert.equal(decAttest.key[1], DEPLOYMENT.shipBastionSample.domainHashHex);
  assert.equal(decAttest.val.score, 95);
  assert.equal(decAttest.val.criticals, 0);
});

test('docs/deployment-data.mjs matches deployments/testnet-latest.json and has valid LedgerKeys', () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'deployments/testnet-latest.json'), 'utf8')
  );

  assert.equal(DEPLOYMENT.network, manifest.network);
  assert.equal(DEPLOYMENT.guardContractId, manifest.guardContractId);
  assert.equal(DEPLOYMENT.wasmHashHex, manifest.wasmHashHex);
  assert.deepEqual(DEPLOYMENT.accounts, manifest.accounts);
  assert.deepEqual(DEPLOYMENT.shipBastionSample, manifest.shipBastionSample);

  assert.equal(DEPLOYMENT.assets.length, manifest.assets.length);
  for (const mAsset of manifest.assets) {
    const dAsset = DEPLOYMENT.assets.find((a) => a.symbol === mAsset.symbol);
    assert.ok(dAsset, `Missing asset ${mAsset.symbol}`);
    assert.equal(dAsset.sacAddress, mAsset.sacAddress);
    assert.equal(dAsset.usdPrice1e7, mAsset.usdPrice1e7);
    assert.equal(dAsset.maxDevBps, mAsset.maxDevBps);
    assert.equal(dAsset.sacDeployTx, mAsset.sacDeployTx);
    const mCfg = manifest.configTxs.find((c) => c.symbol === mAsset.symbol);
    assert.equal(dAsset.configureTx, mCfg.configureTx);
    assert.equal(dAsset.fundVaultTx, mCfg.fundVaultTx);
  }

  // Verify every core receipt hash matches manifest + live E2E unlock
  const allHashes = new Set([
    ...DEPLOYMENT.coreReceipts.map((r) => r.txHash),
    ...DEPLOYMENT.setupReceipts.map((r) => r.txHash),
  ]);
  for (const expectedHash of [
    manifest.uploadTxHash,
    manifest.deployTxHash,
    manifest.initTxHash,
    manifest.policyTxHash,
    manifest.merchantAllowTxHash,
    manifest.attestationTxHash,
    ...manifest.settlements.map((s) => s.txHash),
  ]) {
    assert.ok(allHashes.has(expectedHash), `Missing manifest txHash ${expectedHash} in docs manifest`);
  }

  // Verify all 6 precomputed base64 LedgerKeys parse via stellar-sdk XDR
  const allKeys = [
    DEPLOYMENT.ledgerKeys.instance,
    DEPLOYMENT.ledgerKeys.agentPolicy,
    DEPLOYMENT.ledgerKeys.attestation,
    DEPLOYMENT.ledgerKeys.assets.USDC,
    DEPLOYMENT.ledgerKeys.assets.EURC,
    DEPLOYMENT.ledgerKeys.assets.USDT0,
  ];
  for (const keyB64 of allKeys) {
    const parsed = xdr.LedgerKey.fromXDR(keyB64, 'base64');
    assert.ok(parsed.contractData, 'Expected contractData LedgerKey');
  }
});

test('GitHub Pages simulator helpers align with ShipBastion quick-score & x402 v2 spec', () => {
  assert.equal(
    consoleNormalizeDomain('https://www.ShipBastion.com/pricing?ref=orbit'),
    oracleNormalizeDomain('https://www.ShipBastion.com/pricing?ref=orbit')
  );

  // Live ShipBastion /v1/quick-score nested shape
  const liveSample = {
    ok: true,
    domain: 'shipbastion.com',
    checkedAt: '2026-12-20T21:35:12.083Z',
    overall: { score: 83, grade: 'B' },
    engines: {
      vibeshield: {
        ok: true,
        score: 95,
        grade: 'A',
        observatory: '9/11',
        critical: 0,
        secretsLeaked: 0,
      },
    },
  };
  const parsed = parseQuickScorePayload(liveSample);
  assert.equal(parsed.score, 95);
  assert.equal(parsed.overallScore, 83);
  assert.equal(parsed.criticals, 0);
  assert.equal(parsed.grade, 'A');
  assert.equal(parsed.observatory, '9/11');

  // Secret leak must surface as critical > 0
  const leaked = parseQuickScorePayload({
    ok: true,
    overall: { score: 90 },
    engines: { vibeshield: { score: 90, critical: 0, secretsLeaked: 2 } },
  });
  assert.equal(leaked.criticals, 2);

  // x402 v2 preview shape + FX rounding
  const preview = buildX402Preview('shipbastion.com', 0.05);
  assert.equal(preview.x402Version, 2);
  assert.equal(preview.accepts.length, 3);
  const usdc = preview.accepts.find((a) => a.extra.symbol === 'USDC');
  const eurc = preview.accepts.find((a) => a.extra.symbol === 'EURC');
  assert.equal(usdc.amount, '500000');
  assert.equal(eurc.amount, '462963'); // ceil(500000 * 1e7 / 10800000)
  assert.equal(eurc.extra.guardContractId, DEPLOYMENT.guardContractId);
});

test('docs/ static console has intact DOM bindings and zero exposed secrets', () => {
  const requiredFiles = [
    '.nojekyll',
    'favicon.svg',
    'index.html',
    'styles.css',
    'app.mjs',
    'xdr-lite.mjs',
    'deployment-data.mjs',
  ];
  for (const f of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, 'docs', f)), `Missing docs/${f}`);
  }

  const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'docs/app.mjs'), 'utf8');

  // Every static document.getElementById('...') in app.mjs must exist in index.html
  const idMatches = [...appJs.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(idMatches.length >= 15, 'Expected DOM bindings in app.mjs');
  for (const id of new Set(idMatches)) {
    assert.ok(
      html.includes(`id="${id}"`),
      `docs/app.mjs references #${id} which is missing from docs/index.html`
    );
  }

  // Zero Stellar secret seeds (S + 55 base32 chars) or private key markers across docs/
  const secretSeedRe = /\bS[A-Z2-7]{55}\b/;
  const privKeyRe = /-----BEGIN [A-Z ]*PRIVATE KEY-----|testnet-keys\.json/i;
  for (const f of requiredFiles) {
    const content = fs.readFileSync(path.join(ROOT, 'docs', f), 'utf8');
    assert.equal(secretSeedRe.test(content), false, `Potential Stellar secret seed found in docs/${f}`);
    assert.equal(privKeyRe.test(content), false, `Potential private key reference found in docs/${f}`);
  }
});
