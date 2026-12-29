use super::{eur, eurc, usdc, World, AQUA, DAY, EUR, EURC, MAX_AGE, P, PAIR, USDC};
use crate::{Error, Side};
use keel_mock_reflector::MockReflectorClient;
use soroban_sdk::Symbol;

fn feeds<'a>(w: &'a World) -> [(&'a MockReflectorClient<'a>, Symbol, i128); 3] {
    [
        (&w.fx, eur(), EUR),
        (&w.cex, usdc(), USDC),
        (&w.cex, eurc(), EURC),
    ]
}

#[test]
fn fair_price_is_fx_over_quote() {
    let w = World::new();
    let id = w.set();
    let usdc_price = 99_990_000_000_000;
    w.set_prices(EUR, usdc_price, EURC);

    let status = w.keel.status(&id);

    assert_eq!(status.get(0).unwrap().fair, EUR * P / usdc_price);
    assert_eq!(status.get(1).unwrap().fair, EUR * P / usdc_price);
}

#[test]
fn stale_fx_quote_or_cross_price_is_rejected() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    for (feed, symbol, price) in feeds(&w) {
        feed.set_price(&symbol, &price, &(w.now() - MAX_AGE - 1));

        assert_eq!(
            w.try_rebalance(id, AQUA, Side::Buy, amount, out),
            Err(Error::StaleOracle),
            "{symbol:?}"
        );
        assert_eq!(w.try_status(id), Err(Error::StaleOracle));
        feed.set_price(&symbol, &price, &w.now());
    }
}

#[test]
fn price_exactly_max_age_old_is_accepted() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    for (feed, symbol, price) in feeds(&w) {
        feed.set_price(&symbol, &price, &(w.now() - MAX_AGE));
    }

    assert!(w.try_rebalance(id, AQUA, Side::Buy, amount, out).is_ok());
}

#[test]
fn timestamp_up_to_one_resolution_ahead_counts_as_fresh() {
    let w = World::new();
    let id = w.set();
    w.fx.set_price(&eur(), &EUR, &(w.now() + 300));

    assert!(w.try_status(id).is_ok());
}

#[test]
fn timestamp_more_than_one_resolution_ahead_is_stale() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    for (feed, symbol, price) in feeds(&w) {
        feed.set_price(&symbol, &price, &(w.now() + 301));

        assert_eq!(w.try_status(id), Err(Error::StaleOracle), "{symbol:?}");
        assert_eq!(
            w.try_rebalance(id, AQUA, Side::Buy, amount, out),
            Err(Error::StaleOracle)
        );
        feed.set_price(&symbol, &price, &w.now());
    }
}

#[test]
fn missing_or_non_positive_price_is_unavailable() {
    let w = World::new();
    let id = w.set();
    for (feed, symbol, price) in feeds(&w) {
        feed.clear_price(&symbol);
        assert_eq!(w.try_status(id), Err(Error::PriceUnavailable), "{symbol:?}");
        for bad in [0, -1] {
            feed.set_price(&symbol, &bad, &w.now());
            assert_eq!(w.try_status(id), Err(Error::PriceUnavailable), "{symbol:?}");
        }
        feed.set_price(&symbol, &price, &w.now());
    }
    assert!(w.try_status(id).is_ok());
}

#[test]
fn quote_depeg_beyond_limit_is_rejected() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    let limit = P / 200;
    for usdc_price in [P - limit - 1, P + limit + 1] {
        w.set_prices(EUR, usdc_price, EURC);
        assert_eq!(w.try_status(id), Err(Error::QuoteDepeg));
        assert_eq!(
            w.try_rebalance(id, AQUA, Side::Buy, amount, out),
            Err(Error::QuoteDepeg)
        );
    }
    for usdc_price in [P - limit, P + limit] {
        w.set_prices(EUR, usdc_price, EURC);
        assert!(w.try_status(id).is_ok());
    }
}

#[test]
fn quote_depeg_check_is_off_when_unset() {
    let w = World::new();
    let id = w.set_with(|m| m.quote_depeg_bps = None);
    w.set_prices(EUR, P * 9 / 10, EURC);

    assert!(w.try_status(id).is_ok());
}

#[test]
fn source_gap_beyond_limit_is_rejected_and_at_limit_accepted() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    // 75 bps of 1.0704 is exactly 0.008028
    let gap = 802_800_000_000;
    for cross in [EUR - gap, EUR + gap] {
        w.set_prices(EUR, USDC, cross);
        assert!(w.try_status(id).is_ok());
    }
    for cross in [EUR - gap - 1, EUR + gap + 1] {
        w.set_prices(EUR, USDC, cross);
        assert_eq!(w.try_status(id), Err(Error::SourceGap));
        assert_eq!(
            w.try_rebalance(id, AQUA, Side::Buy, amount, out),
            Err(Error::SourceGap)
        );
    }
}

#[test]
fn source_gap_check_is_off_without_cross_feed() {
    let w = World::new();
    let id = w.set_with(|m| m.cross_feed = crate::CrossFeed::Off);
    w.set_prices(EUR, USDC, EUR / 2);

    assert!(w.try_status(id).is_ok());
}

#[test]
fn weekend_band_applies_from_friday_2100_to_sunday_2100() {
    let weekday = World::with_pools(-140, -140);
    let id = weekday.set();
    let (amount, out) = weekday.size(AQUA, Side::Buy, -100);
    assert_eq!(weekday.keel.status(&id).get(PAIR).unwrap().band_bps, 50);
    assert!(weekday
        .try_rebalance(id, AQUA, Side::Buy, amount, out)
        .is_ok());

    let weekend = World::with_pools(-140, -140);
    let id = weekend.set();
    // Wednesday noon plus 3 days is Saturday noon
    weekend.advance(3 * DAY);
    let (amount, out) = weekend.size(AQUA, Side::Buy, -100);
    assert_eq!(weekend.keel.status(&id).get(PAIR).unwrap().band_bps, 150);
    assert_eq!(
        weekend.try_rebalance(id, AQUA, Side::Buy, amount, out),
        Err(Error::InsideBand)
    );
}
