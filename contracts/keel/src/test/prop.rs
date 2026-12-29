use super::{Model, World, AQUA_FEE_BPS, BPS, EUR, P, PAIR, UNIT};
use crate::Side;
use proptest::prelude::*;
use soroban_sdk::{token::TokenClient, Address};

const SOROSWAP_FEE_BPS: u32 = 30;

fn loose(w: &World, band: u32, share: u32) -> u32 {
    w.set_with(|m| {
        m.band_bps = band;
        m.weekend_band_bps = band;
        m.keeper_share_bps = share;
        m.keeper_cap_quote = 1_000_000 * UNIT;
        m.max_trade_quote = 1_000_000 * UNIT;
        m.daily_cap_quote = 10_000_000 * UNIT;
    })
}

pub(super) fn fee_bps(venue: u32) -> u32 {
    if venue == PAIR {
        SOROSWAP_FEE_BPS
    } else {
        AQUA_FEE_BPS
    }
}

/// Largest input the model says passes both the overshoot and the execution rule at `fair`
/// (scaled by `P`) and band `band`.
fn max_accepted(model: Model, rc: i128, rq: i128, side: Side, fair: i128, band: i128) -> i128 {
    let ok = |amount: i128| -> bool {
        match side {
            Side::Buy => {
                let (out, q1, c1) = model.swap(rq, rc, amount);
                out > 0 && q1 * P <= fair * c1 && amount * P * BPS <= fair * (BPS - band) * out
            }
            Side::Sell => {
                let (out, c1, q1) = model.swap(rc, rq, amount);
                q1 * P >= fair * c1 && out * P * BPS >= fair * (BPS + band) * amount
            }
        }
    };
    let (mut lo, mut hi) = (0i128, rc.max(rq));
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if ok(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

/// A trader swaps directly on a fixture venue and gets the model's exact output.
fn trade(w: &World, venue: u32, who: &Address, coin_in: bool, amount_in: i128) -> i128 {
    let (rc, rq) = w.reserves(venue);
    let (r_in, r_out) = if coin_in { (rc, rq) } else { (rq, rc) };
    let out = w.model(venue).swap(r_in, r_out, amount_in).0;
    let (token_in, token_out): (&TokenClient, &TokenClient) = if coin_in {
        (&w.coin, &w.quote)
    } else {
        (&w.quote, &w.coin)
    };
    if venue == PAIR {
        token_in.transfer(who, &w.pair.address, &amount_in);
        if w.pair.token_0() == token_out.address {
            w.pair.swap(&out, &0, who);
        } else {
            w.pair.swap(&0, &out, who);
        }
    } else {
        let in_idx = if w.aqua.get_tokens().get(0).unwrap() == token_in.address {
            0
        } else {
            1
        };
        w.aqua.swap(
            who,
            &in_idx,
            &(1 - in_idx),
            &(amount_in as u128),
            &(out as u128),
        );
    }
    out
}

/// Smallest input whose model output is at least `want`.
fn input_for(w: &World, venue: u32, coin_in: bool, want: i128) -> i128 {
    let (rc, rq) = w.reserves(venue);
    let (r_in, r_out) = if coin_in { (rc, rq) } else { (rq, rc) };
    let (mut lo, mut hi) = (0i128, r_in * 100);
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if w.model(venue).swap(r_in, r_out, mid).0 >= want {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    hi
}

struct Snapshot {
    treasury: (i128, i128),
    keeper: (i128, i128),
    venue: (i128, i128),
}

fn snapshot(w: &World, venue: u32) -> Snapshot {
    Snapshot {
        treasury: w.balances(&w.treasury),
        keeper: w.balances(&w.keeper),
        venue: w.reserves(venue),
    }
}

/// Runs one rebalance with a fuzzed size and checks the mandate invariants on the result.
fn check_invariants(
    side: Side,
    dev: i128,
    venue: u32,
    band: u32,
    share: u32,
    usdc: i128,
    pct: i128,
) {
    let w = World::with_pools(dev, dev);
    let id = loose(&w, band, share);
    w.set_prices(EUR, usdc, EUR);
    let (rc, rq) = w.reserves(venue);
    let fair = EUR * P / usdc;
    let ideal = max_accepted(w.model(venue), rc, rq, side, fair, i128::from(band)).max(1);
    let amount = (ideal * pct / 100).max(1);
    let out = match side {
        Side::Buy => w.model(venue).swap(rq, rc, amount).0,
        Side::Sell => w.model(venue).swap(rc, rq, amount).0,
    }
    .max(1);
    let before = snapshot(&w, venue);

    // a venue may refuse the swap itself, so host errors count as refusals too
    let result = w
        .keel
        .try_rebalance(&w.keeper, &id, &venue, &side, &amount, &out);

    let after = snapshot(&w, venue);
    w.assert_keel_empty();
    if result.is_err() {
        assert_eq!(after.treasury, before.treasury);
        assert_eq!(after.keeper, before.keeper);
        assert_eq!(after.venue, before.venue);
        return;
    }
    let (b, s) = (i128::from(band), i128::from(share));
    let (c1, q1) = after.venue;
    match side {
        Side::Buy => {
            let paid = before.treasury.1 - after.treasury.1;
            let bounty = after.keeper.0 - before.keeper.0;
            let got = after.treasury.0 - before.treasury.0 + bounty;
            // never pays more than F * (1 - b) per coin, fees included
            assert!(paid * usdc * BPS <= EUR * (BPS - b) * got);
            // never pushes the venue past fair
            assert!(q1 * usdc <= EUR * c1);
            // bounty value is at most share of the edge
            assert!(bounty * EUR * BPS <= s * (got * EUR - paid * usdc));
            // treasury keeps a non-negative result at fair
            assert!((got - bounty) * EUR >= paid * usdc);
        }
        Side::Sell => {
            let paid = before.treasury.0 - after.treasury.0;
            let bounty = after.keeper.1 - before.keeper.1;
            let got = after.treasury.1 - before.treasury.1 + bounty;
            assert!(got * usdc * BPS >= EUR * (BPS + b) * paid);
            assert!(q1 * usdc >= EUR * c1);
            assert!(bounty * usdc * BPS <= s * (got * usdc - paid * EUR));
            assert!((got - bounty) * usdc >= paid * EUR);
        }
    }
}

/// Attacker pushes the venue out of the band, rebalances as the keeper, then reverses its push.
/// Returns the attacker's result at fair (coin * EUR + quote * P), or None when the contract
/// refused the rebalance.
pub(super) fn sandwich(
    side: Side,
    start: i128,
    venue: u32,
    band: u32,
    share: u32,
    push: i128,
    pct: i128,
) -> Option<i128> {
    let w = World::with_pools(start, start);
    let id = loose(&w, band, share);
    let attacker = w.keeper.clone();
    w.mint(&w.coin, &attacker, 1_000_000 * UNIT);
    w.mint(&w.quote, &attacker, 1_000_000 * UNIT);
    let before = w.balances(&attacker);
    let (rc, rq) = w.reserves(venue);
    let push_bps = i128::from(band) + push;
    // a buy follows a coin dump, a sell follows a coin pump
    let (coin_in, pushed) = match side {
        Side::Buy => (true, rc * push_bps / (2 * BPS)),
        Side::Sell => (false, rq * push_bps / (2 * BPS)),
    };
    let pushed_out = trade(&w, venue, &attacker, coin_in, pushed);

    let (rc, rq) = w.reserves(venue);
    let ideal = max_accepted(w.model(venue), rc, rq, side, EUR, i128::from(band));
    let amount = (ideal * pct / 100).max(1);
    let out = match side {
        Side::Buy => w.model(venue).swap(rq, rc, amount).0,
        Side::Sell => w.model(venue).swap(rc, rq, amount).0,
    };
    if out <= 0 || w.try_rebalance(id, venue, side, amount, out).is_err() {
        return None;
    }

    match side {
        Side::Buy => {
            let cost = input_for(&w, venue, false, pushed);
            trade(&w, venue, &attacker, false, cost);
        }
        Side::Sell => {
            trade(&w, venue, &attacker, true, pushed_out);
        }
    }
    let after = w.balances(&attacker);
    Some((after.0 - before.0) * EUR + (after.1 - before.1) * P)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 160, ..ProptestConfig::default() })]

    #[test]
    fn buys_never_above_band_never_past_fair_and_bounty_within_share(
        dev in -1_500i128..0,
        venue in 0u32..2,
        band in 1u32..300,
        share in 0u32..10_000,
        usdc_bps in -50i128..=50,
        pct in 1i128..300,
    ) {
        check_invariants(Side::Buy, dev, venue, band, share, P + P * usdc_bps / BPS, pct);
    }

    #[test]
    fn sells_never_below_band_never_past_fair_and_bounty_within_share(
        dev in 1i128..1_500,
        venue in 0u32..2,
        band in 1u32..300,
        share in 0u32..10_000,
        usdc_bps in -50i128..=50,
        pct in 1i128..300,
    ) {
        check_invariants(Side::Sell, dev, venue, band, share, P + P * usdc_bps / BPS, pct);
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 64, ..ProptestConfig::default() })]

    #[test]
    fn sandwich_from_fair_loses_money(
        sell in any::<bool>(),
        venue in 0u32..2,
        band in 1u32..300,
        share in 0u32..10_000,
        push in 20i128..600,
        pct in 1i128..=100,
    ) {
        let side = if sell { Side::Sell } else { Side::Buy };
        let net = sandwich(side, 0, venue, band, share, push, pct);
        prop_assume!(net.is_some());
        prop_assert!(net.unwrap() < 0, "attacker net {:?}", net);
    }

    #[test]
    fn sandwich_from_band_edge_loses_when_share_times_band_within_fee(
        sell in any::<bool>(),
        venue in 0u32..2,
        band in 1u32..300,
        share_pct in 0u32..=100,
        push in 20i128..600,
        pct in 1i128..=100,
    ) {
        let side = if sell { Side::Sell } else { Side::Buy };
        let limit = (fee_bps(venue) * 10_000 / band).min(9_999);
        let share = limit * share_pct / 100;
        let start = match side {
            Side::Buy => -i128::from(band),
            Side::Sell => i128::from(band),
        };
        let net = sandwich(side, start, venue, band, share, push, pct);
        prop_assume!(net.is_some());
        prop_assert!(net.unwrap() < 0, "attacker net {:?}", net);
    }
}
