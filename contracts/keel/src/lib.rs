#![no_std]

mod error;
mod math;
mod oracle;
mod rules;
mod storage;
mod types;
mod venue;

pub use error::Error;
pub use types::{
    CrossFeed, Feed, Mandate, MandatePaused, MandateSet, MandateState, Rebalanced, Receipt, Side,
    Venue, VenueStatus,
};

use math::{deviation_bps, is_weekend, mul_div_floor, sub, DAY_S, PRICE_SCALE};
use soroban_sdk::{contract, contractimpl, token::TokenClient, Address, Env, Vec};
use venue::Pool;

/// Peg keeping under a treasury mandate. Any keeper may call `rebalance`; the contract accepts
/// only trades that move an allowlisted pool toward the oracle fair price at a price better
/// than the band, pulls inventory from the treasury through its token allowances, and holds no
/// funds between calls.
#[contract]
pub struct Keel;

#[contractimpl]
impl Keel {
    /// Stores a mandate signed by `treasury` and returns its id.
    pub fn set_mandate(env: Env, treasury: Address, mandate: Mandate) -> Result<u32, Error> {
        treasury.require_auth();
        if mandate.treasury != treasury {
            return Err(Error::InvalidMandate);
        }
        rules::validate(&env, &mandate)?;
        let id = storage::create(&env, &mandate)?;
        MandateSet { id, treasury }.publish(&env);
        Ok(id)
    }

    /// Replaces every field of a mandate except its treasury; the daily spend carries over.
    pub fn update_mandate(env: Env, id: u32, mandate: Mandate) -> Result<(), Error> {
        let stored = storage::mandate(&env, id)?;
        stored.treasury.require_auth();
        if mandate.treasury != stored.treasury {
            return Err(Error::InvalidMandate);
        }
        rules::validate(&env, &mandate)?;
        storage::write_mandate(&env, id, &mandate);
        MandateSet {
            id,
            treasury: stored.treasury,
        }
        .publish(&env);
        Ok(())
    }

    pub fn pause(env: Env, id: u32) -> Result<(), Error> {
        set_paused(&env, id, true)
    }

    pub fn resume(env: Env, id: u32) -> Result<(), Error> {
        set_paused(&env, id, false)
    }

    /// Trades `amount_in` of the treasury's quote (`Buy`) or coin (`Sell`) on venue `venue_idx`
    /// and pays the keeper its bounty from the edge. Fails unless the venue sits outside the
    /// band on the side matching `side`, the trade stays within the caps, ends no further than
    /// fair and executes at or better than the band edge.
    pub fn rebalance(
        env: Env,
        keeper: Address,
        id: u32,
        venue_idx: u32,
        side: Side,
        amount_in: i128,
        min_out: i128,
    ) -> Result<Receipt, Error> {
        keeper.require_auth();
        let mandate = storage::mandate(&env, id)?;
        let state = storage::state(&env, id)?;
        if state.paused {
            return Err(Error::Paused);
        }
        let venue = mandate.venues.get(venue_idx).ok_or(Error::UnknownVenue)?;
        if amount_in <= 0 || min_out <= 0 {
            return Err(Error::InvalidAmount);
        }

        let fair = oracle::fair_price(&env, &mandate)?;
        let band = rules::band(fair, active_band(&env, &mandate))?;
        let pool = Pool::open(&env, &venue, &mandate.coin, &mandate.quote)?;
        let before = pool.reserves(&env)?;
        rules::check_side(&before, &band, side)?;
        let state = spend(
            &env,
            &mandate,
            &state,
            rules::notional(side, amount_in, fair)?,
        )?;

        let out = pool.swap(&env, &mandate, &before, side, amount_in, min_out)?;
        let after = pool.reserves(&env)?;
        rules::check_overshoot(&after, fair, side)?;
        rules::check_execution(side, amount_in, out, &band)?;
        let (edge, bounty) = rules::payout(side, amount_in, out, fair, &mandate)?;
        pay(&env, &mandate, side, &keeper, out, bounty)?;
        storage::write_state(&env, id, &state);

        let receipt = Receipt {
            amount_in,
            amount_out: out,
            fair: fair.lo,
            s0_bps: deviation_bps(before.quote, before.coin, fair.lo)?,
            s1_bps: deviation_bps(after.quote, after.coin, fair.lo)?,
            edge,
            bounty,
        };
        publish_rebalanced(&env, id, venue_idx, side, &receipt, keeper);
        Ok(receipt)
    }

    /// Fair price, spot, deviation and active band for every venue of the mandate. Fails with
    /// the same oracle errors `rebalance` would.
    pub fn status(env: Env, id: u32) -> Result<Vec<VenueStatus>, Error> {
        let mandate = storage::mandate(&env, id)?;
        let fair = oracle::fair_price(&env, &mandate)?;
        let band_bps = active_band(&env, &mandate);
        let mut statuses = Vec::new(&env);
        for venue in mandate.venues.iter() {
            let reserves =
                Pool::open(&env, &venue, &mandate.coin, &mandate.quote)?.reserves(&env)?;
            statuses.push_back(VenueStatus {
                venue,
                fair: fair.lo,
                spot: mul_div_floor(reserves.quote, PRICE_SCALE, reserves.coin)?,
                deviation_bps: deviation_bps(reserves.quote, reserves.coin, fair.lo)?,
                band_bps,
                reserve_coin: reserves.coin,
                reserve_quote: reserves.quote,
            });
        }
        Ok(statuses)
    }

    pub fn mandate(env: Env, id: u32) -> Result<Mandate, Error> {
        storage::mandate(&env, id)
    }

    pub fn state(env: Env, id: u32) -> Result<MandateState, Error> {
        storage::state(&env, id)
    }
}

fn set_paused(env: &Env, id: u32, paused: bool) -> Result<(), Error> {
    let mandate = storage::mandate(env, id)?;
    mandate.treasury.require_auth();
    let state = storage::state(env, id)?;
    storage::write_state(env, id, &MandateState { paused, ..state });
    MandatePaused { id, paused }.publish(env);
    Ok(())
}

fn active_band(env: &Env, mandate: &Mandate) -> u32 {
    if is_weekend(env.ledger().timestamp()) {
        mandate.weekend_band_bps
    } else {
        mandate.band_bps
    }
}

/// Applies the per-trade and daily caps and returns the state to store if the trade succeeds.
fn spend(
    env: &Env,
    mandate: &Mandate,
    state: &MandateState,
    notional: i128,
) -> Result<MandateState, Error> {
    if notional > mandate.max_trade_quote {
        return Err(Error::TradeCapExceeded);
    }
    let day = env.ledger().timestamp() / DAY_S;
    let earlier = if state.day == day {
        state.spent_quote
    } else {
        0
    };
    let spent = earlier.checked_add(notional).ok_or(Error::Overflow)?;
    if spent > mandate.daily_cap_quote {
        return Err(Error::DailyCapExceeded);
    }
    Ok(MandateState {
        paused: state.paused,
        day,
        spent_quote: spent,
    })
}

fn pay(
    env: &Env,
    mandate: &Mandate,
    side: Side,
    keeper: &Address,
    out: i128,
    bounty: i128,
) -> Result<(), Error> {
    let received = match side {
        Side::Buy => &mandate.coin,
        Side::Sell => &mandate.quote,
    };
    let token = TokenClient::new(env, received);
    let this = env.current_contract_address();
    if bounty > 0 {
        token.transfer(&this, keeper, &bounty);
    }
    token.transfer(&this, &mandate.treasury, &sub(out, bounty)?);
    Ok(())
}

fn publish_rebalanced(
    env: &Env,
    id: u32,
    venue: u32,
    side: Side,
    receipt: &Receipt,
    keeper: Address,
) {
    Rebalanced {
        id,
        venue,
        side,
        amount_in: receipt.amount_in,
        amount_out: receipt.amount_out,
        fair: receipt.fair,
        s0_bps: receipt.s0_bps,
        s1_bps: receipt.s1_bps,
        edge: receipt.edge,
        bounty: receipt.bounty,
        keeper,
    }
    .publish(env);
}

mod test;
