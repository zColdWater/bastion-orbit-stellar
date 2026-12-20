# Bastion Orbit — Stellar Agent Spending-Policy Guard & Multi-Stablecoin x402 Gate

Built for **Stellar Hacks: Full Orbit** on Stellar Protocol 30 (`soroban-sdk 30.0.0`, `stellar-cli 30.0.1`, `@stellar/stellar-sdk 17.5.0`, Node `>=22`).

> **Live Interactive Testnet Explorer & x402 Verifier Console (GitHub Pages):**  
> **[https://zcoldwater.github.io/bastion-orbit-stellar/](https://zcoldwater.github.io/bastion-orbit-stellar/)**  
> Verify live Soroban Protocol-30 contract state directly in your browser (zero-dependency `getLedgerEntries` XDR decoder), live Horizon verification of all **8 core Testnet receipts** (plus 8 setup txs), live Merchant `USDC`/`EURC`/`USDT0` SAC balances, interactive Pre-Pay Security Gate & `settle_x402` policy simulator (`api.shipbastion.com/v1/quick-score` + `#1–#19` contract error trace), and 3-layer architecture walkthrough — no wallet or local install required.

## What It Does & Who It Is For

Autonomous AI agents calling paid HTTP `402` (`x402`) APIs need hard on-chain financial and security guardrails. **Bastion Orbit** protects agent treasuries and merchants across three layers:

1. **On-Chain Agent Spending-Policy Vault (`contracts/bastion-guard/src/lib.rs`)**:
   - Enforces per-call USD caps (`max_per_call_usd7`), rolling 24-hour (`86,400s`) spending limits (`daily_limit_usd7`), strict per-agent merchant allowlists, unique 32-byte `payment_id` replay protection, and an instant owner kill switch (`revoke_agent`).
2. **Multi-Stablecoin (`USDC`, `EURC`, `USDT0`) Settlement + FX Price Guard**:
   - Normalizes heterogeneous stablecoin amounts (`USDC` @ `$1.00`, `EURC` @ `$1.08`, `USDT0` @ `$1.00`) into 7-decimal USD accounting against each agent's budget, protected by an FX deviation circuit breaker (`max_dev_bps`) and 24-hour price staleness check.
3. **Pre-Pay Security Gate (`src/shipbastion-oracle.mjs`) & Telemetry Console (`src/server.mjs`)**:
   - Queries live security intelligence (`https://api.shipbastion.com/v1/quick-score`) for exposed secrets, missing security headers, and critical web issues, writes verifiable attestations on Soroban (`record_attestation`), and blocks `settle_x402` if a merchant endpoint's score drops below policy or reports critical findings.
   - Provides a multi-stablecoin `x402` v2 HTTP server (`GET /api/x402/audit-brief`) that verifies `PolicySettledEvent` directly against Soroban RPC (`getTransaction`), blocks payment replay (`HTTP 409`), and streams live Testnet contract telemetry (`GET /` & `GET /api/telemetry`).

---

## Verified Live Stellar Testnet References

Deployment artifact: [`deployments/testnet-latest.json`](./deployments/testnet-latest.json) (`network: stellar:testnet`, `Protocol 30`):

- **BastionGuard Contract ID:** `CA2KHRBKBZZUZBFOGEPO6YUDFRDI4MV2ONKZ3SBMSYROIYFGHBVVXIYE`
  - Upload WASM (`fe67cbcc53af9f5ccb112c7112fe67a8f1c569db9477b42b5a0930bed5b0adbe`): [`7ad01eac3a99cc68c548bbde7b2e0ff02f33b2afa454141c3bf350992f0b05fb`](https://lab.stellar.org/transactions/7ad01eac3a99cc68c548bbde7b2e0ff02f33b2afa454141c3bf350992f0b05fb)
  - Deploy Contract: [`ba54304454d5bd2fa97502310b5b8bed5fc8284b876718f65c6c1a3fe3dda1ed`](https://lab.stellar.org/transactions/ba54304454d5bd2fa97502310b5b8bed5fc8284b876718f65c6c1a3fe3dda1ed)
  - Live ShipBastion Attestation (`shipbastion.com`, `score=95`, `criticals=0`): [`973a383e0207395f2fe1748e1784eaafc05e20720062caa27e547b80068f0fb2`](https://lab.stellar.org/transactions/973a383e0207395f2fe1748e1784eaafc05e20720062caa27e547b80068f0fb2)
- **Testnet Stablecoin SACs Deployed:**
  - `USDC`: `CDWUYCZGASNI6YHT3FYYM3NIDDU6ZCJQWU6OZ7MKNFVESK5FCMPRCQCX` — `0.05 USDC` settlement tx [`72abe226f2dd2fea65b0e6a977070bede229760c2e2a628a002ecad5c936db88`](https://lab.stellar.org/transactions/72abe226f2dd2fea65b0e6a977070bede229760c2e2a628a002ecad5c936db88)
  - `EURC`: `CDLW7NS2YXTKDHDRPBGEWBCJHKMSB55WDU6OQ7FUYZTEQOAWJL7KHQYZ` — `0.05 EURC` (`$0.054` USD) settlement tx [`fdbae0f18da1e54993b82868639a4c44f00397a95023e216a82711d62601710c`](https://lab.stellar.org/transactions/fdbae0f18da1e54993b82868639a4c44f00397a95023e216a82711d62601710c) (plus E2E x402 `EURC` unlock tx [`5a33b6a4bbca00376dde8c1ccf4aaae7f8df4f85c85ea2feefe74561bedcfbe8`](https://lab.stellar.org/transactions/5a33b6a4bbca00376dde8c1ccf4aaae7f8df4f85c85ea2feefe74561bedcfbe8))
  - `USDT0`: `CCFACYXUCMDV4ZJ52YPVP7C56TI2PJXQA5GCEQLY633XXOEQFGJUT5UV` — `0.05 USDT0` settlement tx [`2d9ea9c5b2d6a1136a340094972733ef6bf47bd8523e4b08631928b80b6a67b7`](https://lab.stellar.org/transactions/2d9ea9c5b2d6a1136a340094972733ef6bf47bd8523e4b08631928b80b6a67b7)

---

## Architecture

```text
  Agent CLI / Client ──1. GET /api/x402/audit-brief──▶ Bastion x402 Server
         │                                                   │
         │ ◀──2. HTTP 402 PAYMENT-REQUIRED (USDC/EURC/USDT0)──┘
         │
         ├──3. Passive Pre-Pay Check ──▶ ShipBastion API (api.shipbastion.com/v1/quick-score)
         │                                   │ (score >= min_score && criticals == 0)
         ├──4. Attestor writes attestation ──▶ Soroban BastionGuard (record_attestation)
         ├──5. Agent settles policy payment ─▶ Soroban BastionGuard (settle_x402 -> SEP-41 SAC transfer)
         │
         └──6. Retry w/ PAYMENT-SIGNATURE ───▶ Server verifies PolicySettledEvent via Soroban RPC
                                               └─▶ Returns HTTP 200 + PAYMENT-RESPONSE + Telemetry
```

---

## How to Run

### Prerequisites

- **Rust + Cargo** with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI** `30.0.1+` (only needed to recompile the `.wasm` contract)
- **Node.js** `>=22.0.0`

### 1. Run Offline Smart Contract & JS Tests

```bash
# Smart contract unit & invariant tests (4 tests)
cargo test

# JS oracle, x402 header, server verification & browser XDR decoder tests (9 tests)
npm install
npm test
```

### 2. Build the Soroban WASM Contract

```bash
stellar contract build
```

### 3. Deploy Fresh Ephemeral Testnet Contract + Run Live E2E x402 Demo

No private keys or mainnet funds are needed — the scripts fund fresh Testnet accounts automatically via Friendbot and write ignored keys strictly to `.secrets/testnet-keys.json`:

```bash
# One-command full Testnet deployment, 3-stablecoin settlement, and policy rejection checks
npm run deploy:testnet

# Live E2E guarded EURC x402 payment -> Soroban verification -> HTTP 200 unlock -> 409 anti-replay
npm run demo
```

### 4. Start Telemetry Console & x402 API Server

```bash
npm run serve
# Opens http://127.0.0.1:4320
```

In another terminal, test the CLI against any domain:

```bash
node src/cli.mjs check https://shipbastion.com
node src/cli.mjs pay "http://127.0.0.1:4320/api/x402/audit-brief?domain=shipbastion.com" --asset EURC --domain shipbastion.com
```
