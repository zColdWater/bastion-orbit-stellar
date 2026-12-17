#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Symbol,
};

const USD_SCALE: i128 = 10_000_000; // 7 decimals (Stellar stroop scale)
const BPS_SCALE: i128 = 10_000;
const DAY_SECS: u64 = 86_400;
const STALE_PRICE_SECS: u64 = 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    ContractPaused = 3,
    AgentNotRegistered = 4,
    AgentInactive = 5,
    MerchantNotAllowed = 6,
    AssetNotEnabled = 7,
    InvalidAmount = 8,
    ExceedsPerCallCap = 9,
    ExceedsDailyLimit = 10,
    AttestationMissing = 11,
    AttestationExpired = 12,
    SecurityScoreTooLow = 13,
    CriticalFindingsDetected = 14,
    AlreadySettled = 15,
    PriceStale = 16,
    PriceDeviationTooHigh = 17,
    MathOverflow = 18,
    InvalidPolicy = 19,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Owner,
    Attestor,
    Paused,
    Stats,
    AssetConfig(Address),
    AgentPolicy(Address),
    MerchantAllowed(Address, Address),
    Attestation(BytesN<32>),
    Settled(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetConfig {
    pub symbol: Symbol,
    pub usd_price_1e7: i128,
    pub max_dev_bps: u32,
    pub updated_at: u64,
    pub enabled: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicy {
    pub max_per_call_usd7: i128,
    pub daily_limit_usd7: i128,
    pub spent_today_usd7: i128,
    pub window_start: u64,
    pub min_security_score: u32,
    pub require_attestation: bool,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SecurityAttestation {
    pub score: u32,
    pub criticals: u32,
    pub verified_at: u64,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardStats {
    pub total_settlements: u64,
    pub total_volume_usd7: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicySettledEvent {
    #[topic]
    pub agent: Address,
    #[topic]
    pub asset: Address,
    #[topic]
    pub merchant: Address,
    pub payment_id: BytesN<32>,
    pub domain_hash: BytesN<32>,
    pub amount: i128,
    pub usd_value_1e7: i128,
    pub security_score: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AttestationRecordedEvent {
    #[topic]
    pub domain_hash: BytesN<32>,
    pub score: u32,
    pub criticals: u32,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentRevokedEvent {
    #[topic]
    pub agent: Address,
}

#[contract]
pub struct BastionGuard;

fn require_owner(env: &Env) -> Result<Address, Error> {
    let owner: Address = env
        .storage()
        .instance()
        .get(&DataKey::Owner)
        .ok_or(Error::NotInitialized)?;
    owner.require_auth();
    Ok(owner)
}

fn require_attestor(env: &Env) -> Result<Address, Error> {
    let attestor: Address = env
        .storage()
        .instance()
        .get(&DataKey::Attestor)
        .ok_or(Error::NotInitialized)?;
    attestor.require_auth();
    Ok(attestor)
}

#[contractimpl]
impl BastionGuard {
    /// Initialize the BastionGuard policy vault with an owner and a ShipBastion security attestor.
    pub fn initialize(env: Env, owner: Address, attestor: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Owner) {
            return Err(Error::AlreadyInitialized);
        }
        owner.require_auth();
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Attestor, &attestor);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.storage().instance().set(
            &DataKey::Stats,
            &GuardStats {
                total_settlements: 0,
                total_volume_usd7: 0,
            },
        );
        Ok(())
    }

    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        require_owner(&env)?;
        env.storage().instance().set(&DataKey::Paused, &paused);
        Ok(())
    }

    pub fn set_attestor(env: Env, new_attestor: Address) -> Result<(), Error> {
        require_owner(&env)?;
        env.storage().instance().set(&DataKey::Attestor, &new_attestor);
        Ok(())
    }

    /// Configure an accepted multi-stablecoin asset (e.g. USDC, EURC, USDT0) with its FX USD anchor and deviation guard.
    pub fn configure_asset(
        env: Env,
        asset: Address,
        symbol: Symbol,
        usd_price_1e7: i128,
        max_dev_bps: u32,
        enabled: bool,
    ) -> Result<(), Error> {
        require_owner(&env)?;
        if usd_price_1e7 <= 0 || max_dev_bps > 5_000 {
            return Err(Error::InvalidPolicy);
        }
        let cfg = AssetConfig {
            symbol,
            usd_price_1e7,
            max_dev_bps,
            updated_at: env.ledger().timestamp(),
            enabled,
        };
        env.storage()
            .persistent()
            .set(&DataKey::AssetConfig(asset), &cfg);
        Ok(())
    }

    /// Update asset FX rate with circuit-breaker checks against sudden oracle distortion.
    pub fn update_asset_rate(env: Env, asset: Address, new_usd_price_1e7: i128) -> Result<(), Error> {
        require_attestor(&env)?;
        if new_usd_price_1e7 <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::AssetConfig(asset);
        let mut cfg: AssetConfig = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::AssetNotEnabled)?;

        let diff = (new_usd_price_1e7 - cfg.usd_price_1e7).abs();
        let max_allowed = cfg
            .usd_price_1e7
            .checked_mul(cfg.max_dev_bps as i128)
            .ok_or(Error::MathOverflow)?
            / BPS_SCALE;
        if diff > max_allowed {
            return Err(Error::PriceDeviationTooHigh);
        }

        cfg.usd_price_1e7 = new_usd_price_1e7;
        cfg.updated_at = env.ledger().timestamp();
        env.storage().persistent().set(&key, &cfg);
        Ok(())
    }

    /// Register or update an autonomous agent's USD spending budget and security gate thresholds.
    pub fn set_agent_policy(
        env: Env,
        agent: Address,
        max_per_call_usd7: i128,
        daily_limit_usd7: i128,
        min_security_score: u32,
        require_attestation: bool,
        active: bool,
    ) -> Result<(), Error> {
        require_owner(&env)?;
        if max_per_call_usd7 <= 0 || daily_limit_usd7 < max_per_call_usd7 || min_security_score > 100 {
            return Err(Error::InvalidPolicy);
        }
        let key = DataKey::AgentPolicy(agent);
        let existing: Option<AgentPolicy> = env.storage().persistent().get(&key);
        let (spent_today_usd7, window_start) = match existing {
            Some(prev) => (prev.spent_today_usd7, prev.window_start),
            None => (0, env.ledger().timestamp()),
        };
        let policy = AgentPolicy {
            max_per_call_usd7,
            daily_limit_usd7,
            spent_today_usd7,
            window_start,
            min_security_score,
            require_attestation,
            active,
        };
        env.storage().persistent().set(&key, &policy);
        Ok(())
    }

    /// Instant owner kill-switch for a compromised or runaway agent signer.
    pub fn revoke_agent(env: Env, agent: Address) -> Result<(), Error> {
        require_owner(&env)?;
        let key = DataKey::AgentPolicy(agent.clone());
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::AgentNotRegistered)?;
        policy.active = false;
        env.storage().persistent().set(&key, &policy);
        AgentRevokedEvent { agent }.publish(&env);
        Ok(())
    }

    pub fn set_merchant_allowed(
        env: Env,
        agent: Address,
        merchant: Address,
        allowed: bool,
    ) -> Result<(), Error> {
        require_owner(&env)?;
        env.storage()
            .persistent()
            .set(&DataKey::MerchantAllowed(agent, merchant), &allowed);
        Ok(())
    }

    /// Attestor writes a verified ShipBastion pre-pay domain security score & critical count on-chain.
    pub fn record_attestation(
        env: Env,
        domain_hash: BytesN<32>,
        score: u32,
        criticals: u32,
        ttl_secs: u64,
    ) -> Result<(), Error> {
        require_attestor(&env)?;
        if score > 100 || ttl_secs == 0 {
            return Err(Error::InvalidPolicy);
        }
        let now = env.ledger().timestamp();
        let expires_at = now.checked_add(ttl_secs).ok_or(Error::MathOverflow)?;
        let att = SecurityAttestation {
            score,
            criticals,
            verified_at: now,
            expires_at,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Attestation(domain_hash.clone()), &att);
        AttestationRecordedEvent {
            domain_hash,
            score,
            criticals,
            expires_at,
        }
        .publish(&env);
        Ok(())
    }

    /// Settle an x402 / MPP multi-stablecoin payment on behalf of an authorized agent within policy & security bounds.
    pub fn settle_x402(
        env: Env,
        agent: Address,
        asset: Address,
        merchant: Address,
        amount: i128,
        domain_hash: BytesN<32>,
        payment_id: BytesN<32>,
    ) -> Result<i128, Error> {
        if env.storage().instance().get(&DataKey::Paused).unwrap_or(false) {
            return Err(Error::ContractPaused);
        }
        agent.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        if env
            .storage()
            .persistent()
            .get(&DataKey::Settled(payment_id.clone()))
            .unwrap_or(false)
        {
            return Err(Error::AlreadySettled);
        }

        let policy_key = DataKey::AgentPolicy(agent.clone());
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&policy_key)
            .ok_or(Error::AgentNotRegistered)?;
        if !policy.active {
            return Err(Error::AgentInactive);
        }

        let merchant_ok: bool = env
            .storage()
            .persistent()
            .get(&DataKey::MerchantAllowed(agent.clone(), merchant.clone()))
            .unwrap_or(false);
        if !merchant_ok {
            return Err(Error::MerchantNotAllowed);
        }

        let cfg: AssetConfig = env
            .storage()
            .persistent()
            .get(&DataKey::AssetConfig(asset.clone()))
            .ok_or(Error::AssetNotEnabled)?;
        if !cfg.enabled {
            return Err(Error::AssetNotEnabled);
        }

        let now = env.ledger().timestamp();
        if now.saturating_sub(cfg.updated_at) > STALE_PRICE_SECS {
            return Err(Error::PriceStale);
        }

        let usd_value_1e7 = amount
            .checked_mul(cfg.usd_price_1e7)
            .ok_or(Error::MathOverflow)?
            / USD_SCALE;
        if usd_value_1e7 <= 0 {
            return Err(Error::InvalidAmount);
        }
        if usd_value_1e7 > policy.max_per_call_usd7 {
            return Err(Error::ExceedsPerCallCap);
        }

        if now.saturating_sub(policy.window_start) >= DAY_SECS {
            policy.spent_today_usd7 = 0;
            policy.window_start = now;
        }
        let next_spent = policy
            .spent_today_usd7
            .checked_add(usd_value_1e7)
            .ok_or(Error::MathOverflow)?;
        if next_spent > policy.daily_limit_usd7 {
            return Err(Error::ExceedsDailyLimit);
        }

        let mut sec_score: u32 = 100;
        if policy.require_attestation {
            let att: SecurityAttestation = env
                .storage()
                .persistent()
                .get(&DataKey::Attestation(domain_hash.clone()))
                .ok_or(Error::AttestationMissing)?;
            if now > att.expires_at {
                return Err(Error::AttestationExpired);
            }
            if att.criticals > 0 {
                return Err(Error::CriticalFindingsDetected);
            }
            if att.score < policy.min_security_score {
                return Err(Error::SecurityScoreTooLow);
            }
            sec_score = att.score;
        }

        // Effects before token interaction
        policy.spent_today_usd7 = next_spent;
        env.storage().persistent().set(&policy_key, &policy);
        env.storage()
            .persistent()
            .set(&DataKey::Settled(payment_id.clone()), &true);

        let mut stats: GuardStats = env
            .storage()
            .instance()
            .get(&DataKey::Stats)
            .unwrap_or(GuardStats {
                total_settlements: 0,
                total_volume_usd7: 0,
            });
        stats.total_settlements = stats
            .total_settlements
            .checked_add(1)
            .ok_or(Error::MathOverflow)?;
        stats.total_volume_usd7 = stats
            .total_volume_usd7
            .checked_add(usd_value_1e7)
            .ok_or(Error::MathOverflow)?;
        env.storage().instance().set(&DataKey::Stats, &stats);

        // Transfer from guard vault to approved merchant
        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);

        PolicySettledEvent {
            agent,
            asset,
            merchant,
            payment_id,
            domain_hash,
            amount,
            usd_value_1e7,
            security_score: sec_score,
        }
        .publish(&env);

        Ok(usd_value_1e7)
    }

    pub fn get_policy(env: Env, agent: Address) -> Option<AgentPolicy> {
        env.storage().persistent().get(&DataKey::AgentPolicy(agent))
    }

    pub fn get_asset(env: Env, asset: Address) -> Option<AssetConfig> {
        env.storage().persistent().get(&DataKey::AssetConfig(asset))
    }

    pub fn get_attestation(env: Env, domain_hash: BytesN<32>) -> Option<SecurityAttestation> {
        env.storage()
            .persistent()
            .get(&DataKey::Attestation(domain_hash))
    }

    pub fn is_settled(env: Env, payment_id: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Settled(payment_id))
            .unwrap_or(false)
    }

    pub fn is_merchant_allowed(env: Env, agent: Address, merchant: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::MerchantAllowed(agent, merchant))
            .unwrap_or(false)
    }

    pub fn get_stats(env: Env) -> GuardStats {
        env.storage()
            .instance()
            .get(&DataKey::Stats)
            .unwrap_or(GuardStats {
                total_settlements: 0,
                total_volume_usd7: 0,
            })
    }
}

#[cfg(test)]
mod test;
