/**
 * Verified Stellar Protocol-30 Testnet Deployment & Receipt Manifest for Bastion Orbit.
 * Mirrors deployments/testnet-latest.json + live E2E x402 unlock tx.
 * Zero private keys or secrets — public Testnet contract IDs, addresses, and tx hashes only.
 */

export const RPC_URL = 'https://soroban-testnet.stellar.org';
export const HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const SHIPBASTION_SCORE_API = 'https://api.shipbastion.com/v1/quick-score';
export const LAB_TX_BASE = 'https://lab.stellar.org/transactions/';
export const LAB_CONTRACT_BASE = 'https://lab.stellar.org/smart-contracts/contract-explorer?network=testnet&contractId=';

export const DEPLOYMENT = Object.freeze({
  network: 'stellar:testnet',
  protocol: 'Protocol 30 (soroban-sdk 30.0.0 · stellar-cli 30.0.1)',
  deployedAt: '2026-12-17T05:30:17.381Z',
  guardContractId: 'CA2KHRBKBZZUZBFOGEPO6YUDFRDI4MV2ONKZ3SBMSYROIYFGHBVVXIYE',
  wasmHashHex: 'fe67cbcc53af9f5ccb112c7112fe67a8f1c569db9477b42b5a0930bed5b0adbe',
  accounts: Object.freeze({
    owner: 'GAJJTQ2SMFKEH7KAPTZO623ZCCAWBIU33D7M2CDVPDELWS44WKX3G7ZG',
    attestor: 'GDGKSJIGBF7D2J3P2MSQAOKSTAVY2ZZPRGCWKNMKWS32AVH4RMFZNHZG',
    agent: 'GAZM2QCTRK5VJYRFZ4YTAYUQYXOPCFOXXVIPTBSNFCOCWJQXPYF44MCU',
    merchant: 'GA4SJ56IATX2SSDDNKYFVRVZWUNTF7OVNX4KSANDGUTE3DH6EP4GLHUU',
    issuer: 'GDIC6CK6XVLTKGQDQUNE5EAH454XSTXJPX5GWCOCSHRKLUB6AYELWKZJ',
  }),
  shipBastionSample: Object.freeze({
    domain: 'shipbastion.com',
    domainHashHex: '8a61ffd607708b570b0457711f57562b2dcf7682ef576a237700332b06331942',
    effectiveScore: 95,
    grade: 'B',
    criticals: 0,
  }),
  ledgerKeys: Object.freeze({
    instance: 'AAAABgAAAAE0o8QqDnNMhK4xHu9igyxGjjK6c1WdyCyWIuRgpjhrWwAAABQAAAAB',
    agentPolicy: 'AAAABgAAAAE0o8QqDnNMhK4xHu9igyxGjjK6c1WdyCyWIuRgpjhrWwAAABAAAAABAAAAAgAAAA8AAAALQWdlbnRQb2xpY3kAAAAAEgAAAAAAAAAAMs1AU4q7VOIlzzEwYpDF3PEV171Q+YZNKJwrJhd+C84AAAAB',
    attestation: 'AAAABgAAAAE0o8QqDnNMhK4xHu9igyxGjjK6c1WdyCyWIuRgpjhrWwAAABAAAAABAAAAAgAAAA8AAAALQXR0ZXN0YXRpb24AAAAADQAAACCKYf/WB3CLVwsEV3EfV1YrLc92gu9XaiN3ADMrBjMZQgAAAAE=',
    assets: Object.freeze({
      USDC: 'AAAABgAAAAE0o8QqDnNMhK4xHu9igyxGjjK6c1WdyCyWIuRgpjhrWwAAABAAAAABAAAAAgAAAA8AAAALQXNzZXRDb25maWcAAAAAEgAAAAHtTAsmBJqPYPPZcYZtqBjp7IkwtTzs/YppakkrpRMfEQAAAAE=',
      EURC: 'AAAABgAAAAE0o8QqDnNMhK4xHu9igyxGjjK6c1WdyCyWIuRgpjhrWwAAABAAAAABAAAAAgAAAA8AAAALQXNzZXRDb25maWcAAAAAEgAAAAHXb7ZaxeahnHF4TEsESTqZIPe2HTzofLTGZkg4Fkr+owAAAAE=',
      USDT0: 'AAAABgAAAAE0o8QqDnNMhK4xHu9igyxGjjK6c1WdyCyWIuRgpjhrWwAAABAAAAABAAAAAgAAAA8AAAALQXNzZXRDb25maWcAAAAAEgAAAAGKAWL0EwdeZT3WH1f8XfTRp6bwB0wiQXj293u4kCmTSQAAAAE=',
    }),
  }),
  assets: Object.freeze([
    {
      symbol: 'USDC',
      usdPrice1e7: 10000000,
      maxDevBps: 100,
      sacAddress: 'CDWUYCZGASNI6YHT3FYYM3NIDDU6ZCJQWU6OZ7MKNFVESK5FCMPRCQCX',
      sacDeployTx: 'd75c16941da02d94ad34a3d3b6edd4fe3a6533a69bf616e9acca2000505c4cc5',
      configureTx: 'e72474d1298cf57d0f7135758052f41a84aec21e5e78523578dbcdac079842c4',
      fundVaultTx: '853a4b54e666d33a73c23d71eaff214bb35dacb9a4c45acfb6af5f1b8b43eefe',
    },
    {
      symbol: 'EURC',
      usdPrice1e7: 10800000,
      maxDevBps: 300,
      sacAddress: 'CDLW7NS2YXTKDHDRPBGEWBCJHKMSB55WDU6OQ7FUYZTEQOAWJL7KHQYZ',
      sacDeployTx: '46d508988f8101d6b8673b5e15763aaf0f12e9716a04222e9359e91a77a9bc9b',
      configureTx: '87757f84f4045609ef5db707603923f1caac022710cf5972143051d83d96c03e',
      fundVaultTx: '81fd93687b626aaa9dd56a51a0677bab58387d9151675d174f3b06285076b002',
    },
    {
      symbol: 'USDT0',
      usdPrice1e7: 10000000,
      maxDevBps: 100,
      sacAddress: 'CCFACYXUCMDV4ZJ52YPVP7C56TI2PJXQA5GCEQLY633XXOEQFGJUT5UV',
      sacDeployTx: '075f4fb05ead726f3b166ec93113e61200c8a58d53ed1a4cc8fca7aeb0726099',
      configureTx: '5a1c5f55fe1cb169d0b79d9d93403ea3433b4f21105bfe97933ba93003cd81b7',
      fundVaultTx: '9429b703bcb627739013e244f4af7d487c69af7207cce8b01a6352c0ff2da1e0',
    },
  ]),
  /** 8 Core Verified Stellar Testnet Receipts featured in README.md + deployment manifest */
  coreReceipts: Object.freeze([
    {
      idx: 1,
      stage: 'Deploy',
      label: 'Upload Protocol-30 WASM',
      detail: 'WASM SHA-256 fe67cbcc…adbe uploaded to Stellar Testnet',
      txHash: '7ad01eac3a99cc68c548bbde7b2e0ff02f33b2afa454141c3bf350992f0b05fb',
    },
    {
      idx: 2,
      stage: 'Deploy',
      label: 'Deploy BastionGuard Instance',
      detail: 'Created CA2KHRBK…VXIYE from uploaded Protocol-30 WASM',
      txHash: 'ba54304454d5bd2fa97502310b5b8bed5fc8284b876718f65c6c1a3fe3dda1ed',
    },
    {
      idx: 3,
      stage: 'Policy',
      label: 'Initialize Owner & Attestor',
      detail: 'Bound owner GAJJTQ…G7ZG + ShipBastion attestor GDGKSJ…NHZG',
      txHash: '1ce1e53dc11e18570cc9729783a35c817635009a8c2bc56371d856b0631c3c08',
    },
    {
      idx: 4,
      stage: 'Oracle',
      label: 'Live ShipBastion Security Attestation',
      detail: 'record_attestation(shipbastion.com) -> score=95, criticals=0',
      txHash: '973a383e0207395f2fe1748e1784eaafc05e20720062caa27e547b80068f0fb2',
    },
    {
      idx: 5,
      stage: 'Settle',
      label: 'Guarded x402 Settlement — 0.05 USDC',
      detail: 'settle_x402($0.0500 USD) -> SEP-41 SAC CDWUYC…CQCX · Ledger 6292350',
      txHash: '72abe226f2dd2fea65b0e6a977070bede229760c2e2a628a002ecad5c936db88',
    },
    {
      idx: 6,
      stage: 'Settle',
      label: 'Guarded x402 Settlement — 0.05 EURC',
      detail: 'settle_x402($0.0540 USD @ $1.08 FX) -> SAC CDLW7N…HQYZ · Ledger 6292351',
      txHash: 'fdbae0f18da1e54993b82868639a4c44f00397a95023e216a82711d62601710c',
    },
    {
      idx: 7,
      stage: 'Settle',
      label: 'Guarded x402 Settlement — 0.05 USDT0',
      detail: 'settle_x402($0.0500 USD) -> SEP-41 SAC CCFACY…T5UV · Ledger 6292352',
      txHash: '2d9ea9c5b2d6a1136a340094972733ef6bf47bd8523e4b08631928b80b6a67b7',
    },
    {
      idx: 8,
      stage: 'E2E x402',
      label: 'Live E2E x402 EURC API Unlock + 409 Replay Shield',
      detail: 'HTTP 402 -> Soroban settle_x402 -> PolicySettledEvent -> HTTP 200 -> 409 · Ledger 6292420',
      txHash: '5a33b6a4bbca00376dde8c1ccf4aaae7f8df4f85c85ea2feefe74561bedcfbe8',
    },
  ]),
  setupReceipts: Object.freeze([
    { label: 'set_agent_policy ($0.25/call, $2.00/day, score >= 70)', txHash: '18fe34fecb0c7e4b0ffa84682f79b53778561cedd5992ee6b4391b9596f1382e' },
    { label: 'set_merchant_allowed (agent -> merchant GA4SJ5…LHUU)', txHash: '86e46af44d191170467a5d177444dca443f311406041799b54960eb77296903c' },
    { label: 'Deploy USDC SAC', txHash: 'd75c16941da02d94ad34a3d3b6edd4fe3a6533a69bf616e9acca2000505c4cc5' },
    { label: 'Deploy EURC SAC', txHash: '46d508988f8101d6b8673b5e15763aaf0f12e9716a04222e9359e91a77a9bc9b' },
    { label: 'Deploy USDT0 SAC', txHash: '075f4fb05ead726f3b166ec93113e61200c8a58d53ed1a4cc8fca7aeb0726099' },
    { label: 'configure_asset(USDC @ $1.00, ±100 bps)', txHash: 'e72474d1298cf57d0f7135758052f41a84aec21e5e78523578dbcdac079842c4' },
    { label: 'configure_asset(EURC @ $1.08, ±300 bps)', txHash: '87757f84f4045609ef5db707603923f1caac022710cf5972143051d83d96c03e' },
    { label: 'configure_asset(USDT0 @ $1.00, ±100 bps)', txHash: '5a1c5f55fe1cb169d0b79d9d93403ea3433b4f21105bfe97933ba93003cd81b7' },
  ]),
  negativeChecks: Object.freeze([
    {
      code: '#9',
      name: 'ExceedsPerCallCap',
      scenario: 'Agent attempts $0.50 USDC payment when max_per_call_usd7 = $0.25',
      result: 'Simulation error on settle_x402: HostError: Error(Contract, #9)',
    },
    {
      code: '#11',
      name: 'AttestationMissing',
      scenario: 'Agent attempts settlement for unattested domain evil.example',
      result: 'Simulation error on settle_x402: HostError: Error(Contract, #11)',
    },
    {
      code: '#15',
      name: 'AlreadySettled',
      scenario: 'Agent replays already-settled 32-byte payment_id nonce',
      result: 'Simulation error on settle_x402: HostError: Error(Contract, #15)',
    },
  ]),
  contractErrors: Object.freeze([
    [1, 'AlreadyInitialized', 'initialize() called more than once'],
    [2, 'NotInitialized', 'Owner/attestor storage missing'],
    [3, 'ContractPaused', 'Global owner pause switch engaged'],
    [4, 'AgentNotRegistered', 'No AgentPolicy for signer'],
    [5, 'AgentInactive', 'Owner revoked agent kill-switch'],
    [6, 'MerchantNotAllowed', 'Merchant not on per-agent allowlist'],
    [7, 'AssetNotEnabled', 'SAC asset disabled or unconfigured'],
    [8, 'InvalidAmount', 'Non-positive or zero-USD stroop amount'],
    [9, 'ExceedsPerCallCap', 'Normalized USD exceeds max_per_call_usd7'],
    [10, 'ExceedsDailyLimit', 'Rolling 24h spend exceeds daily_limit_usd7'],
    [11, 'AttestationMissing', 'No ShipBastion attestation for domain_hash'],
    [12, 'AttestationExpired', 'Ledger timestamp > attestation expires_at'],
    [13, 'SecurityScoreTooLow', 'Domain score < policy.min_security_score'],
    [14, 'CriticalFindingsDetected', 'ShipBastion reported criticals > 0'],
    [15, 'AlreadySettled', '32-byte payment_id already consumed'],
    [16, 'PriceStale', 'Asset FX anchor older than 86,400s'],
    [17, 'PriceDeviationTooHigh', 'FX oracle update breaches max_dev_bps'],
    [18, 'MathOverflow', 'Checked i128/u64 arithmetic overflow'],
    [19, 'InvalidPolicy', 'Invalid bounds on policy/asset config'],
  ]),
});
