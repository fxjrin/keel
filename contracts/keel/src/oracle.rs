use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

use crate::{
    math::{mul, mul_div_ceil, mul_div_floor, sub, BPS, PRICE_SCALE},
    CrossFeed, Error, Feed, Mandate,
};

pub(crate) const ORACLE_DECIMALS: u32 = 14;
// one Reflector resolution of clock skew between the oracle and the ledger
const MAX_FUTURE_SKEW_S: u64 = 300;

/// Reflector asset key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Reflector price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[allow(dead_code)] // declares the interface for the generated client only
#[contractclient(name = "ReflectorClient")]
pub trait Reflector {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

/// Fair price in quote per coin, scaled by 1e14, rounded down (`lo`) and up (`hi`). Buy-side
/// checks use `lo` and sell-side checks use `hi`, the stricter choice for the keeper each time.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Fair {
    pub lo: i128,
    pub hi: i128,
}

pub(crate) fn has_price_decimals(env: &Env, feed: &Feed) -> bool {
    ReflectorClient::new(env, &feed.oracle).decimals() == ORACLE_DECIMALS
}

/// Reads every feed of the mandate and applies the staleness, depeg and source gap gates.
pub(crate) fn fair_price(env: &Env, mandate: &Mandate) -> Result<Fair, Error> {
    let fx = fresh_price(env, mandate, &mandate.fx_feed)?;
    let quote = fresh_price(env, mandate, &mandate.quote_feed)?;
    let cross = match &mandate.cross_feed {
        CrossFeed::Off => None,
        CrossFeed::On(feed) => Some(fresh_price(env, mandate, feed)?),
    };
    if let Some(limit) = mandate.quote_depeg_bps {
        if beyond(quote, PRICE_SCALE, limit)? {
            return Err(Error::QuoteDepeg);
        }
    }
    if let Some(cross) = cross {
        if beyond(cross, fx, mandate.max_source_gap_bps)? {
            return Err(Error::SourceGap);
        }
    }
    Ok(Fair {
        lo: mul_div_floor(fx, PRICE_SCALE, quote)?,
        hi: mul_div_ceil(fx, PRICE_SCALE, quote)?,
    })
}

fn fresh_price(env: &Env, mandate: &Mandate, feed: &Feed) -> Result<i128, Error> {
    let data = ReflectorClient::new(env, &feed.oracle)
        .lastprice(&Asset::Other(feed.symbol.clone()))
        .filter(|data| data.price > 0)
        .ok_or(Error::PriceUnavailable)?;
    let now = env.ledger().timestamp();
    let too_old = now.saturating_sub(data.timestamp) > mandate.max_age_s;
    let too_new = data.timestamp > now.saturating_add(MAX_FUTURE_SKEW_S);
    if too_old || too_new {
        return Err(Error::StaleOracle);
    }
    Ok(data.price)
}

/// True when `value` is more than `limit_bps` away from `reference`.
fn beyond(value: i128, reference: i128, limit_bps: u32) -> Result<bool, Error> {
    let gap = sub(value, reference)?
        .checked_abs()
        .ok_or(Error::Overflow)?;
    let distance = mul(gap, BPS)?;
    Ok(distance > mul(i128::from(limit_bps), reference)?)
}
