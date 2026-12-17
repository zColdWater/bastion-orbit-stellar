import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TESTNET_PASSPHRASE,
  addrScVal,
  createClients,
  fetchGuardEvents,
  readContract,
} from './stellar-client.mjs';
import {
  fetchShipBastionScore,
  hashDomain,
  normalizeDomain,
} from './shipbastion-oracle.mjs';
import {
  STELLAR_TESTNET_CAIP2,
  buildStellarPaymentRequired,
  decodeX402Header,
  encodePaymentRequired,
  extractPolicySettledFromTx,
} from './x402-stellar.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DEPLOYMENT = join(ROOT, 'deployments/testnet-latest.json');

function loadDeployment(deploymentPath = DEFAULT_DEPLOYMENT) {
  if (!existsSync(deploymentPath)) {
    throw new Error(`Deployment artifact missing: ${deploymentPath}. Run: npm run deploy:testnet`);
  }
  return JSON.parse(readFileSync(deploymentPath, 'utf8'));
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE',
    ...extraHeaders,
  });
  res.end(body);
}

function renderHtml(dep) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Bastion Orbit — Stellar x402 Agent Guard &amp; Telemetry</title>
  <style>
    :root { color-scheme: dark; --bg: #0b0f17; --card: #121824; --border: #232d42; --text: #e6edf7; --muted: #8ea0bd; --accent: #38bdf8; --ok: #10b981; --warn: #f59e0b; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); padding: 28px 20px; line-height: 1.5; }
    .wrap { max-width: 1080px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 1.65rem; letter-spacing: -0.02em; }
    .sub { color: var(--muted); font-size: 0.95rem; margin-bottom: 22px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; margin-bottom: 20px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; }
    .label { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; }
    .val { font-size: 1.35rem; font-weight: 700; margin-top: 4px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.82rem; word-break: break-all; color: var(--accent); }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 0.88rem; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; font-size: 0.78rem; text-transform: uppercase; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.75rem; font-weight: 600; background: rgba(16,185,129,0.16); color: var(--ok); }
    button { background: var(--accent); color: #05111c; border: 0; border-radius: 7px; padding: 8px 14px; font-weight: 700; cursor: pointer; }
    pre { background: #070a10; border: 1px solid var(--border); border-radius: 8px; padding: 12px; overflow: auto; font-size: 0.8rem; max-height: 280px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Bastion Orbit <span class="pill">${dep.network}</span></h1>
    <div class="sub">Soroban Protocol-30 Agent Spending-Policy Guard, Multi-Stablecoin (USDC / EURC / USDT0) x402 Settlement &amp; ShipBastion Pre-Pay Security Gate</div>

    <div class="grid">
      <div class="card"><div class="label">BastionGuard Contract</div><div class="mono" style="margin-top:6px">${dep.guardContractId}</div></div>
      <div class="card"><div class="label">Total Guarded Settlements</div><div class="val" id="stat-count">—</div></div>
      <div class="card"><div class="label">Guarded USD Volume</div><div class="val" id="stat-vol">—</div></div>
      <div class="card"><div class="label">Agent Spent Today / Daily Cap</div><div class="val" id="stat-cap">—</div></div>
    </div>

    <div class="card" style="margin-bottom:20px">
      <div class="label">Configured Multi-Stablecoin Assets &amp; FX Price Guard</div>
      <table>
        <thead><tr><th>Asset</th><th>SAC Contract</th><th>USD Anchor</th><th>Max Dev Guard</th><th>Merchant Testnet Balance</th></tr></thead>
        <tbody id="assets-body"><tr><td colspan="5">Loading live Stellar Testnet RPC state...</td></tr></tbody>
      </table>
    </div>

    <div class="card" style="margin-bottom:20px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div>
          <div class="label">x402 v2 Challenge Preview</div>
          <div style="color:var(--muted);font-size:0.86rem">Inspect live <code>HTTP 402 PAYMENT-REQUIRED</code> accepts across USDC, EURC, USDT0</div>
        </div>
        <button id="probe-btn">Probe /api/x402/audit-brief</button>
      </div>
      <pre id="probe-out">Click "Probe" to inspect the live Stellar multi-stablecoin 402 challenge.</pre>
    </div>

    <div class="card">
      <div class="label">Live Soroban Contract Events (soroban-testnet.stellar.org)</div>
      <table>
        <thead><tr><th>Ledger</th><th>Topics</th><th>Payload</th><th>Tx Hash</th></tr></thead>
        <tbody id="events-body"><tr><td colspan="4">Loading live getEvents...</td></tr></tbody>
      </table>
    </div>
  </div>

  <script>
    const fmtUsd = (stroops) => '$' + (Number(stroops || 0) / 1e7).toFixed(4);
    async function loadTelemetry() {
      try {
        const res = await fetch('/api/telemetry');
        const data = await res.json();
        document.getElementById('stat-count').textContent = data.stats.total_settlements;
        document.getElementById('stat-vol').textContent = fmtUsd(data.stats.total_volume_usd7);
        document.getElementById('stat-cap').textContent = fmtUsd(data.agentPolicy.spent_today_usd7) + ' / ' + fmtUsd(data.agentPolicy.daily_limit_usd7);

        const ab = document.getElementById('assets-body');
        ab.innerHTML = data.assets.map((a) => \`<tr>
          <td><strong>\${a.symbol}</strong></td>
          <td class="mono">\${a.sacAddress}</td>
          <td>\${fmtUsd(a.onChainConfig?.usd_price_1e7 || a.usdPrice1e7)}</td>
          <td>\${(Number(a.onChainConfig?.max_dev_bps || a.maxDevBps) / 100).toFixed(2)}%</td>
          <td>\${a.merchantBalance ?? '0'} \${a.symbol}</td>
        </tr>\`).join('');

        const eb = document.getElementById('events-body');
        eb.innerHTML = (data.events || []).slice(-10).reverse().map((ev) => \`<tr>
          <td>\${ev.ledger}</td>
          <td class="mono">\${JSON.stringify(ev.topics)}</td>
          <td class="mono">\${JSON.stringify(ev.value)}</td>
          <td class="mono">\${ev.txHash}</td>
        </tr>\`).join('') || '<tr><td colspan="4">No events within recent ledger window yet.</td></tr>';
      } catch (e) {
        document.getElementById('stat-count').textContent = 'RPC err';
      }
    }
    document.getElementById('probe-btn').addEventListener('click', async () => {
      const r = await fetch('/api/x402/audit-brief?domain=shipbastion.com');
      const hdr = r.headers.get('PAYMENT-REQUIRED');
      const json = await r.json();
      document.getElementById('probe-out').textContent = 'HTTP ' + r.status + '\\nPAYMENT-REQUIRED (decoded):\\n' + JSON.stringify(json, null, 2) + (hdr ? '\\n\\nBase64 len: ' + hdr.length : '');
    });
    loadTelemetry();
  </script>
</body>
</html>`;
}

export function createBastionServer(opts = {}) {
  const dep = opts.deployment || loadDeployment(opts.deploymentPath);
  const clients = opts.clients || createClients();
  const consumedPaymentIds = new Set();
  const priceUsdCents = Number(opts.priceUsdCents ?? 5); // $0.05 per guarded audit brief

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderHtml(dep));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          network: dep.network,
          guardContractId: dep.guardContractId,
          assets: dep.assets.map((a) => a.symbol),
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/telemetry') {
        const caller = dep.accounts.owner;
        const [stats, agentPolicy, acctInfo, events] = await Promise.all([
          readContract(clients.rpc, caller, dep.guardContractId, 'get_stats', [], TESTNET_PASSPHRASE),
          readContract(
            clients.rpc,
            caller,
            dep.guardContractId,
            'get_policy',
            [addrScVal(dep.accounts.agent)],
            TESTNET_PASSPHRASE,
          ),
          clients.horizon.loadAccount(dep.accounts.merchant).catch(() => ({ balances: [] })),
          fetchGuardEvents(clients.rpc, dep.guardContractId).catch(() => []),
        ]);

        const balMap = new Map();
        for (const b of acctInfo.balances || []) {
          if (b.asset_code && b.asset_issuer === dep.accounts.issuer) {
            balMap.set(b.asset_code, b.balance);
          }
        }

        const enrichedAssets = [];
        for (const a of dep.assets) {
          const onChainConfig = await readContract(
            clients.rpc,
            caller,
            dep.guardContractId,
            'get_asset',
            [addrScVal(a.sacAddress)],
            TESTNET_PASSPHRASE,
          ).catch(() => null);
          enrichedAssets.push({
            ...a,
            merchantBalance: balMap.get(a.symbol) || '0',
            onChainConfig: onChainConfig
              ? {
                  usd_price_1e7: String(onChainConfig.usd_price_1e7),
                  max_dev_bps: Number(onChainConfig.max_dev_bps),
                  enabled: Boolean(onChainConfig.enabled),
                }
              : null,
          });
        }

        sendJson(res, 200, {
          ok: true,
          network: dep.network,
          guardContractId: dep.guardContractId,
          stats: {
            total_settlements: Number(stats.total_settlements),
            total_volume_usd7: String(stats.total_volume_usd7),
          },
          agentPolicy: agentPolicy
            ? {
                max_per_call_usd7: String(agentPolicy.max_per_call_usd7),
                daily_limit_usd7: String(agentPolicy.daily_limit_usd7),
                spent_today_usd7: String(agentPolicy.spent_today_usd7),
                min_security_score: Number(agentPolicy.min_security_score),
                active: Boolean(agentPolicy.active),
              }
            : null,
          assets: enrichedAssets,
          events: events.map((e) => ({
            ...e,
            value:
              e.value && typeof e.value === 'object'
                ? JSON.parse(
                    JSON.stringify(e.value, (_, v) =>
                      typeof v === 'bigint'
                        ? v.toString()
                        : Buffer.isBuffer(v)
                          ? v.toString('hex')
                          : v,
                    ),
                  )
                : e.value,
          })),
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/x402/audit-brief') {
        const domainParam = url.searchParams.get('domain') || 'shipbastion.com';
        const domain = normalizeDomain(domainParam);
        const expectedDomainHash = hashDomain(domain).toString('hex');

        const paymentRequired = buildStellarPaymentRequired({
          resourceUrl: `${url.origin}${url.pathname}?domain=${encodeURIComponent(domain)}`,
          merchantAddress: dep.accounts.merchant,
          guardContractId: dep.guardContractId,
          usdCents: priceUsdCents,
          assets: dep.assets,
          network: STELLAR_TESTNET_CAIP2,
        });
        const paymentReqHeader = encodePaymentRequired(paymentRequired);

        const sigHeader = req.headers['payment-signature'] || req.headers['x-payment'];
        if (!sigHeader) {
          sendJson(res, 402, paymentRequired, { 'PAYMENT-REQUIRED': paymentReqHeader });
          return;
        }

        let proof;
        try {
          proof = decodeX402Header(sigHeader);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: `Invalid PAYMENT-SIGNATURE header: ${err.message}` });
          return;
        }

        const txHash = String(proof.txHash || proof.transaction || '').trim();
        const paymentIdHex = String(proof.paymentIdHex || proof.paymentId || '').toLowerCase();
        if (!txHash || !paymentIdHex) {
          sendJson(res, 402, { ...paymentRequired, error: 'Missing txHash or paymentIdHex' }, { 'PAYMENT-REQUIRED': paymentReqHeader });
          return;
        }

        if (consumedPaymentIds.has(paymentIdHex)) {
          sendJson(res, 409, { ok: false, error: 'Replay rejected: paymentIdHex already redeemed on server' });
          return;
        }

        const txRes = await clients.rpc.getTransaction(txHash);
        const settled = extractPolicySettledFromTx(txRes, dep.guardContractId);

        if (settled.paymentIdHex.toLowerCase() !== paymentIdHex) {
          sendJson(res, 402, { ...paymentRequired, error: 'paymentIdHex mismatch against on-chain event' }, { 'PAYMENT-REQUIRED': paymentReqHeader });
          return;
        }
        if (settled.merchant !== dep.accounts.merchant) {
          sendJson(res, 402, { ...paymentRequired, error: 'Merchant mismatch in on-chain PolicySettledEvent' }, { 'PAYMENT-REQUIRED': paymentReqHeader });
          return;
        }
        if (settled.domainHashHex.toLowerCase() !== expectedDomainHash) {
          sendJson(res, 402, { ...paymentRequired, error: 'Domain attestation hash mismatch' }, { 'PAYMENT-REQUIRED': paymentReqHeader });
          return;
        }

        const matchingAccept = paymentRequired.accepts.find((a) => a.asset === settled.asset);
        if (!matchingAccept || BigInt(settled.amount) < BigInt(matchingAccept.amount)) {
          sendJson(res, 402, { ...paymentRequired, error: 'Insufficient settled asset amount' }, { 'PAYMENT-REQUIRED': paymentReqHeader });
          return;
        }

        consumedPaymentIds.add(paymentIdHex);
        const dossier = await fetchShipBastionScore(domain);

        const receipt = {
          success: true,
          network: STELLAR_TESTNET_CAIP2,
          transaction: txHash,
          ledger: settled.ledger,
          asset: matchingAccept.extra.symbol,
          sacAddress: settled.asset,
          amount: settled.amount,
          usdValue1e7: settled.usdValue1e7,
          onChainSecurityScore: settled.securityScore,
          payTo: dep.accounts.merchant,
        };
        const receiptHeader = Buffer.from(JSON.stringify(receipt), 'utf8').toString('base64');

        sendJson(
          res,
          200,
          {
            ok: true,
            service: 'Bastion Orbit x402 Multi-Stablecoin Security Brief',
            payment: receipt,
            dossier: {
              domain: dossier.domain,
              overallScore: dossier.overallScore,
              vibeScore: dossier.vibeScore,
              grade: dossier.grade,
              criticals: dossier.criticals,
              high: dossier.high,
              secretsLeaked: dossier.secretsLeaked,
              reportUrl: dossier.reportUrl,
              checkedAt: dossier.checkedAt,
            },
          },
          {
            'PAYMENT-RESPONSE': receiptHeader,
            'X-PAYMENT-RESPONSE': receiptHeader,
          },
        );
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 4320);
  const host = process.env.HOST || '127.0.0.1';
  const dep = loadDeployment();
  const srv = createBastionServer({ deployment: dep });
  srv.listen(port, host, () => {
    console.log(`Bastion Orbit server listening on http://${host}:${port}`);
    console.log(`Contract: ${dep.guardContractId} (${dep.network})`);
  });
}
