import { createHash } from 'node:crypto';

const DEFAULT_ORACLE_BASE = 'https://api.shipbastion.com';

/**
 * Normalize a merchant URL or hostname into a canonical lowercase domain string.
 */
export function normalizeDomain(input) {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) throw new Error('Domain or URL is required');
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const parsed = new URL(withProto);
  return parsed.hostname.replace(/^www\./, '');
}

/**
 * Compute deterministic 32-byte domain hash matching Soroban BytesN<32>.
 */
export function hashDomain(input) {
  const domain = normalizeDomain(input);
  return createHash('sha256').update(domain, 'utf8').digest();
}

/**
 * Compute deterministic 32-byte x402 payment idempotency nonce.
 */
export function buildPaymentId(domain, assetSymbol, seed) {
  const norm = normalizeDomain(domain);
  const material = `${norm}:${assetSymbol}:${seed || `${Date.now()}:${Math.random()}`}`;
  return createHash('sha256').update(material, 'utf8').digest();
}

/**
 * Fetch live security dossier from ShipBastion's passive pre-launch scanner.
 * Returns normalized overall score, vibeShield score, and critical findings count.
 */
export async function fetchShipBastionScore(targetUrl, opts = {}) {
  const domain = normalizeDomain(targetUrl);
  const oracleBase = (opts.oracleBase || DEFAULT_ORACLE_BASE).replace(/\/+$/, '');
  const fetchImpl = opts.fetch || globalThis.fetch;
  const endpoint = `${oracleBase}/v1/quick-score?url=${encodeURIComponent(`https://${domain}`)}`;

  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(endpoint, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`ShipBastion quick-score HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!payload?.ok) {
      throw new Error(payload?.error || 'ShipBastion quick-score returned ok=false');
    }

    const vibe = payload.engines?.vibeshield || {};
    const overallScore = Number(payload.overall?.score ?? vibe.score ?? 0);
    const vibeScore = Number(vibe.score ?? overallScore);
    const criticals = Number(vibe.critical ?? 0);
    const high = Number(vibe.high ?? 0);
    const secretsLeaked = Number(vibe.secretsLeaked ?? 0);

    // Combine overall launch score and VibeShield web security score conservatively.
    const effectiveScore = Math.max(0, Math.min(100, Math.round(vibeScore || overallScore)));
    const totalCriticals = Math.max(0, criticals + secretsLeaked);

    return {
      ok: true,
      domain,
      domainHashHex: hashDomain(domain).toString('hex'),
      overallScore,
      vibeScore,
      effectiveScore,
      grade: payload.overall?.grade || vibe.grade || 'F',
      criticals: totalCriticals,
      high,
      secretsLeaked,
      checkedAt: payload.checkedAt || new Date().toISOString(),
      reportUrl: vibe.reportUrl || `https://shipbastion.com/?scan=${encodeURIComponent(domain)}`,
      raw: payload,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Evaluate whether an attested domain meets an agent's minimum security policy.
 */
export function evaluateSecurityPolicy(dossier, minScore = 70) {
  const passed = dossier.criticals === 0 && dossier.effectiveScore >= minScore;
  const reason = !passed
    ? dossier.criticals > 0
      ? `Blocked: ${dossier.criticals} critical security/secret findings`
      : `Blocked: security score ${dossier.effectiveScore} < min ${minScore}`
    : `Approved: score ${dossier.effectiveScore}/100, 0 critical findings`;
  return { passed, reason };
}
