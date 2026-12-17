#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, Symbol,
};

fn setup_env() -> (
    Env,
    BastionGuardClient<'static>,
    Address,
    Address,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_797_484_000);

    let contract_id = env.register(BastionGuard, ());
    let client = BastionGuardClient::new(&env, &contract_id);

    let owner = Address::generate(&env);
    let attestor = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let usdc_id = env.register_stellar_asset_contract_v2(token_admin.clone()).address();
    let eurc_id = env.register_stellar_asset_contract_v2(token_admin.clone()).address();
    let usdt0_id = env.register_stellar_asset_contract_v2(token_admin).address();

    // Mint 100.00 of each stablecoin into the guard vault
    StellarAssetClient::new(&env, &usdc_id).mint(&contract_id, &1_000_000_000);
    StellarAssetClient::new(&env, &eurc_id).mint(&contract_id, &1_000_000_000);
    StellarAssetClient::new(&env, &usdt0_id).mint(&contract_id, &1_000_000_000);

    client.initialize(&owner, &attestor);

    // Configure USDC ($1.00, 100 bps dev), EURC ($1.08, 300 bps dev), USDT0 ($1.00, 100 bps dev)
    client.configure_asset(&usdc_id, &Symbol::new(&env, "USDC"), &10_000_000, &100, &true);
    client.configure_asset(&eurc_id, &Symbol::new(&env, "EURC"), &10_800_000, &300, &true);
    client.configure_asset(&usdt0_id, &Symbol::new(&env, "USDT0"), &10_000_000, &100, &true);

    // Agent limit: $0.25 per call, $0.50 daily, min ShipBastion score 70
    client.set_agent_policy(&agent, &2_500_000, &5_000_000, &70, &true, &true);
    client.set_merchant_allowed(&agent, &merchant, &true);

    (
        env,
        client,
        owner,
        attestor,
        agent,
        merchant,
        usdc_id,
        eurc_id,
        usdt0_id,
    )
}

fn hash32(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

#[test]
fn test_multi_stablecoin_x402_settlement_and_balances() {
    let (env, client, _owner, _attestor, agent, merchant, usdc, eurc, usdt0) = setup_env();
    let domain = hash32(&env, 0xaa);

    client.record_attestation(&domain, &95, &0, &3600);

    // 0.10 USDC -> $0.10 (1_000_000)
    let usd1 = client.settle_x402(&agent, &usdc, &merchant, &1_000_000, &domain, &hash32(&env, 1));
    assert_eq!(usd1, 1_000_000);

    // 0.10 EURC @ $1.08 -> $0.108 (1_080_000)
    let usd2 = client.settle_x402(&agent, &eurc, &merchant, &1_000_000, &domain, &hash32(&env, 2));
    assert_eq!(usd2, 1_080_000);

    // 0.10 USDT0 -> $0.10 (1_000_000)
    let usd3 = client.settle_x402(&agent, &usdt0, &merchant, &1_000_000, &domain, &hash32(&env, 3));
    assert_eq!(usd3, 1_000_000);

    assert_eq!(TokenClient::new(&env, &usdc).balance(&merchant), 1_000_000);
    assert_eq!(TokenClient::new(&env, &eurc).balance(&merchant), 1_000_000);
    assert_eq!(TokenClient::new(&env, &usdt0).balance(&merchant), 1_000_000);

    let policy = client.get_policy(&agent).unwrap();
    assert_eq!(policy.spent_today_usd7, 3_080_000);
    let stats = client.get_stats();
    assert_eq!(stats.total_settlements, 3);
    assert_eq!(stats.total_volume_usd7, 3_080_000);
}

#[test]
fn test_per_call_and_rolling_daily_caps_and_reset() {
    let (env, client, _owner, _attestor, agent, merchant, usdc, _eurc, _usdt0) = setup_env();
    let domain = hash32(&env, 0xbb);
    client.record_attestation(&domain, &90, &0, &200_000);

    // $0.30 exceeds $0.25 per-call cap
    let res = client.try_settle_x402(&agent, &usdc, &merchant, &3_000_000, &domain, &hash32(&env, 10));
    assert_eq!(res, Err(Ok(Error::ExceedsPerCallCap)));

    // Two $0.25 calls hit exact $0.50 daily budget
    client.settle_x402(&agent, &usdc, &merchant, &2_500_000, &domain, &hash32(&env, 11));
    client.settle_x402(&agent, &usdc, &merchant, &2_500_000, &domain, &hash32(&env, 12));

    // Third $0.05 call exceeds $0.50 daily cap
    let res2 = client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &domain, &hash32(&env, 13));
    assert_eq!(res2, Err(Ok(Error::ExceedsDailyLimit)));

    // Advance 24h + 1s and refresh asset price timestamp -> daily spent resets cleanly
    let now = env.ledger().timestamp() + 86_401;
    env.ledger().set_timestamp(now);
    client.update_asset_rate(&usdc, &10_000_000);

    let usd_next = client.settle_x402(&agent, &usdc, &merchant, &2_000_000, &domain, &hash32(&env, 14));
    assert_eq!(usd_next, 2_000_000);
    assert_eq!(client.get_policy(&agent).unwrap().spent_today_usd7, 2_000_000);
}

#[test]
fn test_shipbastion_security_attestation_gates() {
    let (env, client, _owner, _attestor, agent, merchant, usdc, _eurc, _usdt0) = setup_env();
    let d_missing = hash32(&env, 0x01);
    let d_low = hash32(&env, 0x02);
    let d_crit = hash32(&env, 0x03);
    let d_exp = hash32(&env, 0x04);

    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &d_missing, &hash32(&env, 20)),
        Err(Ok(Error::AttestationMissing))
    );

    client.record_attestation(&d_low, &69, &0, &3600);
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &d_low, &hash32(&env, 21)),
        Err(Ok(Error::SecurityScoreTooLow))
    );

    client.record_attestation(&d_crit, &92, &1, &3600);
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &d_crit, &hash32(&env, 22)),
        Err(Ok(Error::CriticalFindingsDetected))
    );

    client.record_attestation(&d_exp, &95, &0, &100);
    env.ledger().set_timestamp(env.ledger().timestamp() + 101);
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &d_exp, &hash32(&env, 23)),
        Err(Ok(Error::AttestationExpired))
    );
}

#[test]
fn test_replay_merchant_fx_guard_and_revoke() {
    let (env, client, _owner, _attestor, agent, merchant, usdc, eurc, _usdt0) = setup_env();
    let domain = hash32(&env, 0xcc);
    client.record_attestation(&domain, &88, &0, &200_000);

    let pid = hash32(&env, 0x55);
    client.settle_x402(&agent, &usdc, &merchant, &500_000, &domain, &pid);

    // Replay same payment_id fails
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &domain, &pid),
        Err(Ok(Error::AlreadySettled))
    );

    // Rogue merchant rejected
    let rogue = Address::generate(&env);
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &rogue, &500_000, &domain, &hash32(&env, 56)),
        Err(Ok(Error::MerchantNotAllowed))
    );

    // EURC circuit breaker rejects sudden >3% jump ($1.08 -> $1.20)
    assert_eq!(
        client.try_update_asset_rate(&eurc, &12_000_000),
        Err(Ok(Error::PriceDeviationTooHigh))
    );
    // Valid 1% move ($1.08 -> $1.09) succeeds
    client.update_asset_rate(&eurc, &10_900_000);

    // Stale price (>86_400s) rejected
    env.ledger().set_timestamp(env.ledger().timestamp() + 86_401);
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &domain, &hash32(&env, 57)),
        Err(Ok(Error::PriceStale))
    );

    // Instant revoke kills agent
    client.update_asset_rate(&usdc, &10_000_000);
    client.revoke_agent(&agent);
    assert_eq!(
        client.try_settle_x402(&agent, &usdc, &merchant, &500_000, &domain, &hash32(&env, 58)),
        Err(Ok(Error::AgentInactive))
    );
}
