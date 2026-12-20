import {
  DEPLOYMENT,
  HORIZON_URL,
  LAB_CONTRACT_BASE,
  LAB_TX_BASE,
  RPC_URL,
  SHIPBASTION_SCORE_API,
} from './deployment-data.mjs';
import { decodeContractDataEntryXdr } from './xdr-lite.mjs';

const fmtUsd7 = (stroops) => '$' + (Number(stroops || 0n) / 1e7).toFixed(4);
const shortHash = (h) => (h && h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-8)}` : h || '—');
const escapeHtml = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const liveState = {
  latestLedger: null,
  stats: { total_settlements: 8, total_volume_usd7: 4040000n },
  policy: {
    active: true,
    max_per_call_usd7: 2500000n,
    daily_limit_usd7: 20000000n,
    spent_today_usd7: 4040000n,
    min_security_score: 70,
    require_attestation: true,
  },
  attestation: {
    score: 95,
    criticals: 0,
    verified_at: 1797485854n,
    expires_at: 1797572254n,
  },
  assetConfigs: {},
  merchantBalances: {},
  rpcConnected: false,
};

async function sorobanRpc(method, params = {}) {
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`Soroban RPC HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
  return json.result;
}

function renderStatsAndPolicy() {
  const { stats, policy, attestation, latestLedger, rpcConnected } = liveState;
  const badge = document.getElementById('rpc-status-badge');
  if (rpcConnected) {
    badge.className = 'pill pill-ok';
    badge.innerHTML = '<span class="dot"></span>LIVE SOROBAN RPC';
  } else {
    badge.className = 'pill pill-warn';
    badge.innerHTML = '<span class="dot"></span>VERIFIED SNAPSHOT';
  }

  document.getElementById('latest-ledger').textContent = latestLedger ? `#${latestLedger.toLocaleString()}` : '—';
  document.getElementById('kpi-settlements').textContent = String(stats.total_settlements);
  document.getElementById('kpi-volume').textContent = fmtUsd7(stats.total_volume_usd7);
  document.getElementById('kpi-per-call').textContent = fmtUsd7(policy.max_per_call_usd7);
  document.getElementById('kpi-daily').textContent = `${fmtUsd7(policy.spent_today_usd7)} / ${fmtUsd7(policy.daily_limit_usd7)}`;

  const pct = Math.min(100, (Number(policy.spent_today_usd7) / Math.max(1, Number(policy.daily_limit_usd7))) * 100);
  document.getElementById('daily-bar').style.width = `${pct.toFixed(1)}%`;
  document.getElementById('daily-pct').textContent = `${pct.toFixed(1)}% of rolling 24h cap used · agent active=${policy.active}`;

  document.getElementById('kpi-attestation').textContent = `${attestation.score}/100 (${attestation.criticals} crit)`;
  document.getElementById('kpi-attestation-sub').textContent =
    `shipbastion.com · min policy ${policy.min_security_score}/100 · require_attestation=${policy.require_attestation}`;
}

function renderAssetsTable() {
  const tbody = document.getElementById('assets-tbody');
  tbody.innerHTML = DEPLOYMENT.assets
    .map((a) => {
      const liveCfg = liveState.assetConfigs[a.symbol];
      const price1e7 = liveCfg?.usd_price_1e7 ?? BigInt(a.usdPrice1e7);
      const maxDev = liveCfg?.max_dev_bps ?? a.maxDevBps;
      const enabled = liveCfg ? Boolean(liveCfg.enabled) : true;
      const bal = liveState.merchantBalances[a.symbol] ?? 'Loading…';
      const sourceTag = liveCfg
        ? '<span class="pill pill-ok">On-Chain</span>'
        : '<span class="pill pill-cyan">Configured</span>';
      return `<tr>
        <td><strong>${escapeHtml(a.symbol)}</strong> ${sourceTag}</td>
        <td class="mono"><a href="${LAB_CONTRACT_BASE}${a.sacAddress}" target="_blank" rel="noopener">${shortHash(a.sacAddress)}</a></td>
        <td class="mono">${fmtUsd7(price1e7)}</td>
        <td class="mono">&plusmn;${(Number(maxDev) / 100).toFixed(2)}% (${maxDev} bps)</td>
        <td class="mono ok">${escapeHtml(bal)} ${escapeHtml(a.symbol)}</td>
        <td>${enabled ? '<span class="pill pill-ok">Enabled</span>' : '<span class="pill pill-err">Disabled</span>'}</td>
      </tr>`;
    })
    .join('');
}

function renderReceiptsTable() {
  const tbody = document.getElementById('receipts-tbody');
  tbody.innerHTML = DEPLOYMENT.coreReceipts
    .map((r) => {
      const stageClass =
        r.stage === 'Settle' || r.stage === 'E2E x402'
          ? 'pill-ok'
          : r.stage === 'Oracle'
            ? 'pill-violet'
            : 'pill-cyan';
      return `<tr data-tx="${r.txHash}">
        <td class="mono muted">#${r.idx}</td>
        <td><span class="pill ${stageClass}">${escapeHtml(r.stage)}</span></td>
        <td>
          <strong>${escapeHtml(r.label)}</strong>
          <div class="muted" style="font-size:0.78rem;margin-top:2px">${escapeHtml(r.detail)}</div>
        </td>
        <td class="mono">
          <a href="${LAB_TX_BASE}${r.txHash}" target="_blank" rel="noopener">${shortHash(r.txHash)}</a>
        </td>
        <td class="mono" id="tx-ledger-${r.idx}">Checking…</td>
        <td id="tx-status-${r.idx}"><span class="pill pill-cyan">Pending RPC</span></td>
      </tr>`;
    })
    .join('');

  const setupBody = document.getElementById('setup-receipts-tbody');
  setupBody.innerHTML = DEPLOYMENT.setupReceipts
    .map(
      (s, i) => `<tr>
        <td class="mono muted">#${i + 9}</td>
        <td>${escapeHtml(s.label)}</td>
        <td class="mono"><a href="${LAB_TX_BASE}${s.txHash}" target="_blank" rel="noopener">${s.txHash}</a></td>
      </tr>`
    )
    .join('');
}

function renderNegativeChecksAndErrors() {
  const negBody = document.getElementById('neg-checks-tbody');
  negBody.innerHTML = DEPLOYMENT.negativeChecks
    .map(
      (n) => `<tr>
        <td><span class="pill pill-err">${escapeHtml(n.code)} ${escapeHtml(n.name)}</span></td>
        <td>${escapeHtml(n.scenario)}</td>
        <td class="mono rose">${escapeHtml(n.result)}</td>
      </tr>`
    )
    .join('');

  const errGrid = document.getElementById('errors-grid');
  errGrid.innerHTML = DEPLOYMENT.contractErrors
    .map(
      ([code, name, desc]) => `<div class="err-item">
        <div class="mono"><strong class="cyan">#${code}</strong> <strong>${escapeHtml(name)}</strong></div>
        <div class="muted" style="margin-top:2px">${escapeHtml(desc)}</div>
      </div>`
    )
    .join('');
}

async function fetchLiveSorobanAndHorizon() {
  const keys = [
    DEPLOYMENT.ledgerKeys.instance,
    DEPLOYMENT.ledgerKeys.agentPolicy,
    DEPLOYMENT.ledgerKeys.attestation,
    DEPLOYMENT.ledgerKeys.assets.USDC,
    DEPLOYMENT.ledgerKeys.assets.EURC,
    DEPLOYMENT.ledgerKeys.assets.USDT0,
  ];
  try {
    const [health, entriesRes, acctRes] = await Promise.all([
      sorobanRpc('getHealth'),
      sorobanRpc('getLedgerEntries', { keys }),
      fetch(`${HORIZON_URL}/accounts/${DEPLOYMENT.accounts.merchant}`).then((r) => (r.ok ? r.json() : null)),
    ]);

    liveState.latestLedger = entriesRes.latestLedger || health.latestLedger;
    liveState.rpcConnected = health.status === 'healthy';

    const decoded = (entriesRes.entries || []).map((e) => ({
      liveUntil: e.liveUntilLedgerSeq,
      lastMod: e.lastModifiedLedgerSeq,
      data: decodeContractDataEntryXdr(e.xdr),
    }));

    for (const entry of decoded) {
      const k = entry.data.key;
      const v = entry.data.val;
      if (k === 'LEDGER_KEY_CONTRACT_INSTANCE' && v?.storage) {
        if (v.storage.Stats) {
          liveState.stats = {
            total_settlements: Number(v.storage.Stats.total_settlements),
            total_volume_usd7: BigInt(v.storage.Stats.total_volume_usd7),
          };
        }
        const wasmEl = document.getElementById('wasm-live-badge');
        if (v.executable?.wasmHashHex === DEPLOYMENT.wasmHashHex) {
          wasmEl.className = 'pill pill-ok';
          wasmEl.textContent = `WASM MATCH · TTL #${entry.liveUntil}`;
        }
      } else if (Array.isArray(k) && k[0] === 'AgentPolicy' && v) {
        liveState.policy = v;
      } else if (Array.isArray(k) && k[0] === 'Attestation' && v) {
        liveState.attestation = v;
      } else if (Array.isArray(k) && k[0] === 'AssetConfig' && v?.symbol) {
        liveState.assetConfigs[String(v.symbol)] = v;
      }
    }

    if (acctRes?.balances) {
      for (const b of acctRes.balances) {
        if (b.asset_code && b.asset_issuer === DEPLOYMENT.accounts.issuer) {
          liveState.merchantBalances[b.asset_code] = b.balance;
        }
      }
    }
  } catch (err) {
    liveState.rpcConnected = false;
    document.getElementById('rpc-err-note').textContent = `Live RPC note: ${err.message}`;
  }
  renderStatsAndPolicy();
  renderAssetsTable();
}

async function verifyAllCoreReceiptsLive() {
  const summaryEl = document.getElementById('verify-summary');
  summaryEl.textContent = 'Querying Horizon Testnet for all 8 receipts…';
  let okCount = 0;

  await Promise.all(
    DEPLOYMENT.coreReceipts.map(async (r) => {
      const ledEl = document.getElementById(`tx-ledger-${r.idx}`);
      const stEl = document.getElementById(`tx-status-${r.idx}`);
      try {
        const res = await fetch(`${HORIZON_URL}/transactions/${r.txHash}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const tx = await res.json();
        const ledger = tx.ledger_attr ?? tx.ledger ?? '—';
        const ts = tx.created_at ? tx.created_at.replace('T', ' ').replace('Z', 'Z') : '';
        ledEl.innerHTML = `#${escapeHtml(ledger)}<div class="muted" style="font-size:0.72rem">${escapeHtml(ts)}</div>`;
        if (tx.successful) {
          okCount++;
          stEl.innerHTML = `<span class="pill pill-ok">VERIFIED · ${escapeHtml(tx.fee_charged)} stroops</span>`;
        } else {
          stEl.innerHTML = '<span class="pill pill-err">FAILED ON-CHAIN</span>';
        }
      } catch (err) {
        ledEl.textContent = '—';
        stEl.innerHTML = `<span class="pill pill-warn">RPC: ${escapeHtml(err.message)}</span>`;
      }
    })
  );

  summaryEl.innerHTML =
    okCount === DEPLOYMENT.coreReceipts.length
      ? `<span class="pill pill-ok">${okCount}/${DEPLOYMENT.coreReceipts.length} VERIFIED ON STELLAR TESTNET</span>`
      : `<span class="pill pill-warn">${okCount}/${DEPLOYMENT.coreReceipts.length} verified</span>`;
}

// ── Interactive Pre-Pay Security Gate & settle_x402 Policy Simulator ─────────

export function normalizeDomain(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return 'shipbastion.com';
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      s = s.replace(/^https?:\/\//, '');
    }
  }
  return s.split('/')[0].split(':')[0].replace(/\.$/, '').replace(/^www\./, '') || 'shipbastion.com';
}

export function parseQuickScorePayload(j) {
  const vibe = j?.engines?.vibeshield || {};
  const overallScore = Number(j?.overall?.score ?? j?.overallScore ?? vibe.score ?? j?.score ?? 0);
  const vibeScore = Number(vibe.score ?? j?.vibeScore ?? overallScore);
  const effectiveScore = Math.max(0, Math.min(100, Math.round(vibeScore || overallScore)));
  const criticals = Math.max(
    0,
    Number(vibe.critical ?? j?.criticals ?? j?.summary?.critical ?? 0) + Number(vibe.secretsLeaked ?? 0)
  );
  return {
    score: effectiveScore,
    overallScore,
    criticals,
    grade: vibe.grade || j?.overall?.grade || j?.grade || (effectiveScore >= 90 ? 'A' : effectiveScore >= 70 ? 'B' : 'C'),
    observatory: vibe.observatory || null,
    checkedAt: j?.checkedAt || null,
  };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildX402Preview(domain, usdDollars) {
  const baseUsd7 = BigInt(Math.max(1, Math.round(usdDollars * 1e7)));
  const accepts = DEPLOYMENT.assets.map((a) => {
    const price = BigInt(liveState.assetConfigs[a.symbol]?.usd_price_1e7 ?? a.usdPrice1e7);
    const rawAmount = (baseUsd7 * 10_000_000n + price - 1n) / price;
    return {
      scheme: 'bastion-guard',
      network: DEPLOYMENT.network,
      asset: a.sacAddress,
      amount: rawAmount.toString(),
      payTo: DEPLOYMENT.accounts.merchant,
      maxTimeoutSeconds: 300,
      extra: {
        symbol: a.symbol,
        usdPrice1e7: price.toString(),
        guardContractId: DEPLOYMENT.guardContractId,
        decimals: 7,
      },
    };
  });
  return {
    x402Version: 2,
    error: 'Payment required',
    resource: {
      url: `https://api.shipbastion.com/api/x402/audit-brief?domain=${encodeURIComponent(domain)}`,
      method: 'GET',
      description: 'ShipBastion Guarded Intelligence API settled via Soroban BastionGuard',
      mimeType: 'application/json',
    },
    accepts,
  };
}

async function runPolicySimulation(opts = {}) {
  const domainInput = document.getElementById('sim-domain').value;
  const assetSym = document.getElementById('sim-asset').value;
  const amountUsd = Number(document.getElementById('sim-amount').value || 0.05);
  const scenario = opts.scenario || 'normal';

  const domain = normalizeDomain(domainInput);
  const domainHashHex = await sha256Hex(domain);
  const traceEl = document.getElementById('sim-trace');
  const verdictEl = document.getElementById('sim-verdict');
  const jsonEl = document.getElementById('sim-json');

  traceEl.innerHTML = '<div class="trace-step">Querying live ShipBastion Pre-Pay Oracle (api.shipbastion.com/v1/quick-score)…</div>';

  let oracle = { score: 95, overallScore: 83, criticals: 0, grade: 'A', observatory: '9/11', live: false, note: 'fallback' };
  if (scenario !== 'unattested') {
    try {
      const r = await fetch(`${SHIPBASTION_SCORE_API}?url=${encodeURIComponent(`https://${domain}`)}`);
      if (r.ok) {
        const j = await r.json();
        if (j?.ok !== false) {
          const parsed = parseQuickScorePayload(j);
          oracle = {
            ...parsed,
            live: true,
            note: 'live api.shipbastion.com/v1/quick-score',
          };
        }
      }
    } catch {
      oracle = {
        score: domain === 'shipbastion.com' ? 95 : 82,
        overallScore: domain === 'shipbastion.com' ? 83 : 80,
        criticals: 0,
        grade: 'B',
        observatory: null,
        live: false,
        note: 'offline fallback',
      };
    }
  }

  const assetDef = DEPLOYMENT.assets.find((a) => a.symbol === assetSym) || DEPLOYMENT.assets[0];
  const price1e7 = Number(liveState.assetConfigs[assetSym]?.usd_price_1e7 ?? assetDef.usdPrice1e7);
  const amountStroops = Math.round((amountUsd * 1e7 * 1e7) / price1e7);
  const usdValue1e7 = Math.floor((amountStroops * price1e7) / 1e7);

  const policy = liveState.policy;
  const maxPerCall = Number(policy.max_per_call_usd7);
  const dailyLimit = Number(policy.daily_limit_usd7);
  const spentToday = Number(policy.spent_today_usd7);
  const minScore = Number(policy.min_security_score);

  const steps = [];
  let blockedError = null;

  const check = (label, ok, detail, errCode) => {
    steps.push({ label, ok, detail, errCode });
    if (!ok && !blockedError) blockedError = errCode;
  };

  check('1. Contract Pause & Agent Kill-Switch', Boolean(policy.active), `paused=false · agent.active=${policy.active}`, 'Error(Contract, #5) AgentInactive');
  check('2. Replay Nonce Guard (32-byte payment_id)', scenario !== 'replay', scenario === 'replay' ? 'payment_id already exists in DataKey::Settled' : 'Fresh random 32-byte payment_id', 'Error(Contract, #15) AlreadySettled');
  check('3. Per-Agent Merchant Allowlist', scenario !== 'unallowed', scenario === 'unallowed' ? 'Merchant not in DataKey::MerchantAllowed' : `Allowed merchant ${shortHash(DEPLOYMENT.accounts.merchant)}`, 'Error(Contract, #6) MerchantNotAllowed');
  check('4. FX Normalization & Staleness Guard', scenario !== 'fx_dev', scenario === 'fx_dev' ? `FX shock > ±${assetDef.maxDevBps} bps circuit breaker` : `${(amountStroops / 1e7).toFixed(4)} ${assetSym} × ${fmtUsd7(price1e7)} = ${fmtUsd7(usdValue1e7)} USD`, 'Error(Contract, #17) PriceDeviationTooHigh');
  check('5. Per-Call Spend Cap (max_per_call_usd7)', usdValue1e7 <= maxPerCall, `${fmtUsd7(usdValue1e7)} <= ${fmtUsd7(maxPerCall)}`, 'Error(Contract, #9) ExceedsPerCallCap');
  check('6. Rolling 24h Daily Budget (daily_limit_usd7)', spentToday + usdValue1e7 <= dailyLimit, `${fmtUsd7(spentToday + usdValue1e7)} <= ${fmtUsd7(dailyLimit)}`, 'Error(Contract, #10) ExceedsDailyLimit');
  check(
    '7. ShipBastion Pre-Pay Security Attestation',
    scenario !== 'unattested' && oracle.criticals === 0 && oracle.score >= minScore,
    scenario === 'unattested'
      ? `No on-chain attestation for domain_hash ${domainHashHex.slice(0, 14)}…`
      : `${domain}: score=${oracle.score}/100 (min ${minScore}), criticals=${oracle.criticals} [${oracle.note}]`,
    scenario === 'unattested'
      ? 'Error(Contract, #11) AttestationMissing'
      : oracle.criticals > 0
        ? 'Error(Contract, #14) CriticalFindingsDetected'
        : 'Error(Contract, #13) SecurityScoreTooLow'
  );

  traceEl.innerHTML = steps
    .map(
      (s) => `<div class="trace-step ${s.ok ? 'pass' : 'fail'}">
        <div>
          <strong>${escapeHtml(s.label)}</strong>
          <div class="muted mono" style="font-size:0.75rem">${escapeHtml(s.detail)}</div>
        </div>
        <span class="pill ${s.ok ? 'pill-ok' : 'pill-err'}">${s.ok ? 'PASS' : escapeHtml(s.errCode)}</span>
      </div>`
    )
    .join('');

  if (blockedError) {
    verdictEl.className = 'pill pill-err';
    verdictEl.textContent = `BLOCKED ON-CHAIN · ${blockedError}`;
  } else {
    verdictEl.className = 'pill pill-ok';
    verdictEl.textContent = `APPROVED FOR SETTLE_X402 · ${(amountStroops / 1e7).toFixed(4)} ${assetSym} (${fmtUsd7(usdValue1e7)})`;
  }

  const x402Payload = buildX402Preview(domain, amountUsd);
  jsonEl.textContent = JSON.stringify(
    {
      domain,
      domainHashHex,
      shipBastionOracle: scenario === 'unattested' ? null : oracle,
      contractVerdict: blockedError ? { ok: false, error: blockedError } : { ok: true, method: 'settle_x402', normalizedUsd7: String(usdValue1e7) },
      x402PaymentRequired: x402Payload,
    },
    null,
    2
  );
}

function wireCopyButtons() {
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = btn.getAttribute('data-copy');
      try {
        await navigator.clipboard.writeText(val);
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = orig; }, 1200);
      } catch {
        // ignore clipboard permission fallback
      }
    });
  });
}

function wirePresets() {
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.getAttribute('data-preset');
      const domEl = document.getElementById('sim-domain');
      const assetEl = document.getElementById('sim-asset');
      const amtEl = document.getElementById('sim-amount');
      if (p === 'valid-eurc') {
        domEl.value = 'shipbastion.com'; assetEl.value = 'EURC'; amtEl.value = '0.05';
        runPolicySimulation({ scenario: 'normal' });
      } else if (p === 'over-cap') {
        domEl.value = 'shipbastion.com'; assetEl.value = 'USDC'; amtEl.value = '0.50';
        runPolicySimulation({ scenario: 'normal' });
      } else if (p === 'unattested') {
        domEl.value = 'evil.example'; assetEl.value = 'USDC'; amtEl.value = '0.05';
        runPolicySimulation({ scenario: 'unattested' });
      } else if (p === 'replay') {
        domEl.value = 'shipbastion.com'; assetEl.value = 'USDT0'; amtEl.value = '0.05';
        runPolicySimulation({ scenario: 'replay' });
      } else if (p === 'fx-guard') {
        domEl.value = 'shipbastion.com'; assetEl.value = 'EURC'; amtEl.value = '0.05';
        runPolicySimulation({ scenario: 'fx_dev' });
      }
    });
  });
}

async function boot() {
  renderStatsAndPolicy();
  renderAssetsTable();
  renderReceiptsTable();
  renderNegativeChecksAndErrors();
  wireCopyButtons();
  wirePresets();

  document.getElementById('refresh-rpc-btn').addEventListener('click', () => {
    fetchLiveSorobanAndHorizon();
    verifyAllCoreReceiptsLive();
  });
  document.getElementById('verify-all-btn').addEventListener('click', verifyAllCoreReceiptsLive);
  document.getElementById('sim-run-btn').addEventListener('click', () => runPolicySimulation({ scenario: 'normal' }));

  await Promise.all([fetchLiveSorobanAndHorizon(), verifyAllCoreReceiptsLive(), runPolicySimulation({ scenario: 'normal' })]);
}

if (typeof document !== 'undefined') {
  boot();
}
