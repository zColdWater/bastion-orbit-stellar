import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBastionServer } from '../src/server.mjs';
import { executeGuardedPay } from '../src/cli.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  if (!existsSync(join(ROOT, '.secrets/testnet-keys.json')) || !existsSync(join(ROOT, 'deployments/testnet-latest.json'))) {
    console.log('0. First run detected — deploying fresh Testnet contract & Friendbot accounts...');
    execFileSync(process.execPath, [join(ROOT, 'scripts/deploy-and-verify.mjs')], { stdio: 'inherit' });
  }

  const server = createBastionServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    console.log(`1. Started ephemeral Bastion Orbit x402 server at ${baseUrl}`);

    // Execute live Stellar Testnet EURC guarded x402 flow
    const endpoint = `${baseUrl}/api/x402/audit-brief?domain=shipbastion.com`;
    console.log(`2. Executing guarded EURC x402 settlement against live Stellar Testnet...`);
    const result = await executeGuardedPay({
      endpoint,
      assetSymbol: 'EURC',
      targetDomain: 'shipbastion.com',
    });

    assert.equal(result.challengeStatus, 402);
    assert.equal(result.unlockedStatus, 200, `Unexpected unlocked response (${result.unlockedStatus}): ${JSON.stringify(result.unlockedBody)}`);
    assert.equal(result.unlockedBody.ok, true);
    assert.equal(result.unlockedBody.payment.asset, 'EURC');

    console.log(`   - Attestation Tx: ${result.attestationTxHash}`);
    console.log(`   - Settlement Tx:  ${result.settlementTxHash}`);
    console.log(`   - ShipBastion Score: ${result.shipBastionScore}/100`);

    // Verify anti-replay protection blocks reuse of identical tx/paymentId
    console.log('3. Verifying server replay guard rejects reused PAYMENT-SIGNATURE...');
    const replayRes = await fetch(endpoint, {
      headers: { 'PAYMENT-SIGNATURE': result.proofHeader },
    });
    assert.equal(replayRes.status, 409);
    console.log(`   - [PASS] Replay returned HTTP ${replayRes.status}`);

    // Verify live telemetry endpoint reflects on-chain state & Soroban events
    console.log('4. Checking live /api/telemetry endpoint...');
    const telRes = await fetch(`${baseUrl}/api/telemetry`);
    assert.equal(telRes.status, 200);
    const tel = await telRes.json();
    assert.ok(tel.stats.total_settlements >= 4);
    assert.ok(tel.events.length >= 1);
    console.log(
      `   - On-chain total_settlements=${tel.stats.total_settlements}, volume_usd7=${tel.stats.total_volume_usd7}, events=${tel.events.length}`,
    );
    console.log('\nE2E DEMO PASSED CLEANLY!');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error('Demo E2E failed:', err);
  process.exit(1);
});
