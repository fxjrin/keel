use core::cmp::Ordering;

use soroban_sdk::{token::TokenClient, Env};

use crate::{
    math::{mul, mul_div_ceil, mul_div_floor, sub, BPS, PRICE_SCALE},
    oracle::{self, Fair},
    venue::{Pool, Reserves},
    CrossFeed, Error, Mandate, Side,
};

const MAX_VENUES: u32 = 8;
const TOKEN_DECIMALS: u32 = 7;

/// Band edge prices scaled by 1e14: a buy needs the spot below `buy_limit` and must execute at or
/// under it; a sell needs the spot above `sell_limit` and must execute at or over it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Band {
    pub buy_limit: i128,
    pub sell_limit: i128,
}

pub(crate) fn validate(env: &Env, mandate: &Mandate) -> Result<(), Error> {
    let below_one = |bps: u32| i128::from(bps) < BPS;
    let fields_ok = mandate.coin != mandate.quote
        && mandate.max_age_s > 0
        && mandate.band_bps > 0
        && mandate.band_bps <= mandate.weekend_band_bps
        && below_one(mandate.weekend_band_bps)
        && below_one(mandate.keeper_share_bps)
        && below_one(mandate.max_source_gap_bps)
        && mandate.quote_depeg_bps.is_none_or(below_one)
        && mandate.max_trade_quote > 0
        && mandate.daily_cap_quote > 0
        && mandate.keeper_cap_quote >= 0
        && (1..=MAX_VENUES).contains(&mandate.venues.len());
    if !fields_ok {
        return Err(Error::InvalidMandate);
    }
    for token in [&mandate.coin, &mandate.quote] {
        if TokenClient::new(env, token).decimals() != TOKEN_DECIMALS {
            return Err(Error::InvalidMandate);
        }
    }
    let cross = match &mandate.cross_feed {
        CrossFeed::Off => None,
        CrossFeed::On(feed) => Some(feed),
    };
    for feed in [Some(&mandate.fx_feed), Some(&mandate.quote_feed), cross]
        .into_iter()
        .flatten()
    {
        if !oracle::has_price_decimals(env, feed) {
            return Err(Error::InvalidMandate);
        }
    }
    for venue in mandate.venues.iter() {
        Pool::open(env, &venue, &mandate.coin, &mandate.quote)?;
    }
    Ok(())
}

pub(crate) fn band(fair: Fair, band_bps: u32) -> Result<Band, Error> {
    let width = i128::from(band_bps);
    Ok(Band {
        buy_limit: mul_div_floor(fair.lo, BPS - width, BPS)?,
        sell_limit: mul_div_ceil(fair.hi, BPS + width, BPS)?,
    })
}

/// Compares `quote / coin` with a price scaled by 1e14 without dividing.
fn cmp_price(quote: i128, coin: i128, price: i128) -> Result<Ordering, Error> {
    Ok(mul(quote, PRICE_SCALE)?.cmp(&mul(price, coin)?))
}

pub(crate) fn check_side(reserves: &Reserves, band: &Band, side: Side) -> Result<(), Error> {
    let below = cmp_price(reserves.quote, reserves.coin, band.buy_limit)? == Ordering::Less;
    let above = cmp_price(reserves.quote, reserves.coin, band.sell_limit)? == Ordering::Greater;
    match (side, below, above) {
        (_, false, false) => Err(Error::InsideBand),
        (Side::Buy, true, _) | (Side::Sell, _, true) => Ok(()),
        _ => Err(Error::WrongSide),
    }
}

/// Trade size in quote units; a sell is valued at fair, rounded up.
pub(crate) fn notional(side: Side, amount_in: i128, fair: Fair) -> Result<i128, Error> {
    match side {
        Side::Buy => Ok(amount_in),
        Side::Sell => mul_div_ceil(amount_in, fair.hi, PRICE_SCALE),
    }
}

pub(crate) fn check_overshoot(after: &Reserves, fair: Fair, side: Side) -> Result<(), Error> {
    let crossed = match side {
        Side::Buy => cmp_price(after.quote, after.coin, fair.lo)? == Ordering::Greater,
        Side::Sell => cmp_price(after.quote, after.coin, fair.hi)? == Ordering::Less,
    };
    if crossed {
        return Err(Error::Overshoot);
    }
    Ok(())
}

/// The average price of the trade, fees included, must be at or better than the band edge.
pub(crate) fn check_execution(
    side: Side,
    amount_in: i128,
    out: i128,
    band: &Band,
) -> Result<(), Error> {
    let worse = match side {
        Side::Buy => cmp_price(amount_in, out, band.buy_limit)? == Ordering::Greater,
        Side::Sell => cmp_price(out, amount_in, band.sell_limit)? == Ordering::Less,
    };
    if worse {
        return Err(Error::ExecutionOutsideBand);
    }
    Ok(())
}

/// Returns `(edge, bounty)`: the edge in quote units at fair, and the keeper's bounty in the asset
/// the treasury received.
pub(crate) fn payout(
    side: Side,
    amount_in: i128,
    out: i128,
    fair: Fair,
    mandate: &Mandate,
) -> Result<(i128, i128), Error> {
    let edge = match side {
        Side::Buy => sub(mul_div_floor(out, fair.lo, PRICE_SCALE)?, amount_in)?,
        Side::Sell => sub(out, mul_div_ceil(amount_in, fair.hi, PRICE_SCALE)?)?,
    };
    let share = i128::from(mandate.keeper_share_bps);
    let bounty_quote = mul_div_floor(edge, share, BPS)?.min(mandate.keeper_cap_quote);
    let bounty = match side {
        Side::Buy => mul_div_floor(bounty_quote, PRICE_SCALE, fair.hi)?,
        Side::Sell => bounty_quote,
    };
    Ok((edge, bounty))
}
