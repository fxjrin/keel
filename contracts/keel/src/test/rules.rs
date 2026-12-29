use super::{
    doubles::{DrainAquaPool, DrainPair, GiftAquaPool},
    pool_quote, Model, World, AQUA, DAY, EUR, P, PAIR, POOL_COIN, UNIT,
};
use crate::{Error, MandateState, Side, Venue};
use keel_mock_soroswap::SoroswapPair;
use soroban_sdk::vec;

#[test]
fn inside_band_is_rejected() {
    // a spot exactly on a band edge is still inside
    for (pair_dev, aqua_dev) in [(-50, 50), (-40, 49)] {
        let w = World::with_pools(pair_dev, aqua_dev);
        let id = w.set();
        assert_eq!(
            w.try_rebalance(id, PAIR, Side::Buy, UNIT, 1),
            Err(Error::InsideBand)
        );
        assert_eq!(
            w.try_rebalance(id, AQUA, Side::Sell, UNIT, 1),
            Err(Error::InsideBand)
        );
        assert_eq!(
            w.try_rebalance(id, PAIR, Side::Sell, UNIT, 1),
            Err(Error::InsideBand)
        );
    }
}

#[test]
fn buy_above_band_and_sell_below_band_are_wrong_side() {
    let w = World::with_pools(-180, 180);
    let id = w.set();

    assert_eq!(
        w.try_rebalance(id, PAIR, Side::Sell, UNIT, 1),
        Err(Error::WrongSide)
    );
    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Buy, UNIT, 1),
        Err(Error::WrongSide)
    );
}

#[test]
fn invalid_amounts_and_unknown_venue_are_rejected() {
    let w = World::new();
    let id = w.set();

    assert_eq!(
        w.try_rebalance(id, 2, Side::Buy, UNIT, 1),
        Err(Error::UnknownVenue)
    );
    for (amount, min_out) in [(0, 1), (-1, 1), (UNIT, 0), (UNIT, -1)] {
        assert_eq!(
            w.try_rebalance(id, PAIR, Side::Buy, amount, min_out),
            Err(Error::InvalidAmount)
        );
    }
}

#[test]
fn trade_cap_counts_sell_notional_at_fair() {
    let w = World::with_pools(180, 180);
    let id = w.set_with(|m| m.max_trade_quote = 100 * UNIT);
    let (rc, rq) = w.reserves(AQUA);
    // the largest coin amount worth at most 100 quote at 1.0704
    let at_cap = 100 * UNIT * P / EUR;
    let out = Model::Aquarius(super::AQUA_FEE_BPS)
        .swap(rc, rq, at_cap + 1)
        .0;

    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Sell, at_cap + 1, out),
        Err(Error::TradeCapExceeded)
    );
    let out = Model::Aquarius(super::AQUA_FEE_BPS).swap(rc, rq, at_cap).0;
    assert!(w.try_rebalance(id, AQUA, Side::Sell, at_cap, out).is_ok());
    assert_eq!(w.keel.state(&id).spent_quote, 100 * UNIT);
}

#[test]
fn trade_cap_counts_buy_input() {
    let w = World::new();
    let id = w.set_with(|m| m.max_trade_quote = 100 * UNIT);

    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Buy, 100 * UNIT + 1, 1),
        Err(Error::TradeCapExceeded)
    );
}

#[test]
fn daily_cap_accumulates_and_resets_next_utc_day() {
    let w = World::with_pools(-900, -900);
    let id = w.set_with(|m| {
        m.max_trade_quote = 100 * UNIT;
        m.daily_cap_quote = 250 * UNIT;
    });
    let buy = |amount: i128| {
        let (rc, rq) = w.reserves(AQUA);
        let out = Model::Aquarius(super::AQUA_FEE_BPS).swap(rq, rc, amount).0;
        w.try_rebalance(id, AQUA, Side::Buy, amount, out)
    };
    let today = w.now() / DAY;

    assert!(buy(100 * UNIT).is_ok());
    assert!(buy(100 * UNIT).is_ok());
    assert_eq!(buy(100 * UNIT), Err(Error::DailyCapExceeded));
    assert!(buy(50 * UNIT).is_ok());
    assert_eq!(
        w.keel.state(&id),
        MandateState {
            paused: false,
            day: today,
            spent_quote: 250 * UNIT
        }
    );
    assert_eq!(buy(UNIT), Err(Error::DailyCapExceeded));

    w.advance(DAY);
    assert!(buy(100 * UNIT).is_ok());
    assert_eq!(
        w.keel.state(&id),
        MandateState {
            paused: false,
            day: today + 1,
            spent_quote: 100 * UNIT
        }
    );
}

#[test]
fn overshoot_past_fair_is_rejected() {
    let w = World::with_pools(-180, 180);
    let id = w.set();
    let (amount, out) = w.size(PAIR, Side::Buy, 30);
    assert_eq!(
        w.try_rebalance(id, PAIR, Side::Buy, amount, out),
        Err(Error::Overshoot)
    );

    let (amount, out) = w.size(AQUA, Side::Sell, -30);
    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Sell, amount, out),
        Err(Error::Overshoot)
    );
}

#[test]
fn landing_on_fair_is_not_overshoot() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, 0);

    let receipt = w.try_rebalance(id, AQUA, Side::Buy, amount, out).unwrap();

    assert!(receipt.s1_bps <= 0);
}

#[test]
fn execution_worse_than_band_is_rejected() {
    let w = World::with_pools(-60, 60);
    let id = w.set();
    let (amount, out) = w.size(PAIR, Side::Buy, -10);
    assert_eq!(
        w.try_rebalance(id, PAIR, Side::Buy, amount, out),
        Err(Error::ExecutionOutsideBand)
    );

    let (amount, out) = w.size(AQUA, Side::Sell, 10);
    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Sell, amount, out),
        Err(Error::ExecutionOutsideBand)
    );
}

#[test]
fn short_output_from_venue_is_rejected() {
    let w = World::new();
    let (coin, quote) = (w.coin.address.clone(), w.quote.address.clone());
    let drain_pair = w
        .env
        .register(DrainPair, (&coin, &quote, POOL_COIN, pool_quote(-180)));
    let drain_aqua = w.env.register(
        DrainAquaPool,
        (&coin, &quote, POOL_COIN as u128, pool_quote(-180) as u128),
    );
    let id = w.set_with(|m| {
        m.venues = vec![
            &m.venues.env(),
            Venue::Soroswap(drain_pair),
            Venue::AquariusCp(drain_aqua),
        ]
    });
    let before = w.balances(&w.treasury);

    for venue in [0, 1] {
        assert_eq!(
            w.try_rebalance(id, venue, Side::Buy, 10 * UNIT, 9 * UNIT),
            Err(Error::ShortOutput)
        );
    }
    assert_eq!(w.balances(&w.treasury), before);
}

#[test]
fn input_left_unspent_by_venue_is_rejected() {
    let w = World::new();
    let gift = w.env.register(
        GiftAquaPool,
        (
            &w.coin.address,
            &w.quote.address,
            POOL_COIN as u128,
            pool_quote(-180) as u128,
        ),
    );
    w.mint(&w.coin, &gift, POOL_COIN);
    let id = w.set_with(|m| m.venues = vec![&m.venues.env(), Venue::AquariusCp(gift.clone())]);
    let before = w.balances(&w.treasury);

    assert_eq!(
        w.try_rebalance(id, 0, Side::Buy, 10 * UNIT, 9 * UNIT),
        Err(Error::InputNotSpent)
    );
    assert_eq!(w.balances(&w.treasury), before);
    w.assert_keel_empty();
}

#[test]
fn empty_venue_is_rejected() {
    let w = World::new();
    let empty = w
        .env
        .register(SoroswapPair, (&w.coin.address, &w.quote.address));
    let id = w.set_with(|m| m.venues = vec![&m.venues.env(), Venue::Soroswap(empty)]);

    assert_eq!(
        w.try_rebalance(id, 0, Side::Buy, UNIT, 1),
        Err(Error::EmptyVenue)
    );
    assert_eq!(w.try_status(id), Err(Error::EmptyVenue));
}
