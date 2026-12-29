use super::{doubles::SixDecimalToken, new_token, World, AQUA, UNIT};
use crate::{Error, MandateState, Side, Venue};
use keel_mock_reflector::MockReflector;
use keel_mock_soroswap::SoroswapPair;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    vec, Address, IntoVal, InvokeError, Symbol,
};

extern crate std;

#[test]
fn set_mandate_returns_sequential_ids_and_stores_the_mandate() {
    let w = World::new();
    let first = w.set();
    let second = w.set_with(|m| m.band_bps = 80);

    assert_eq!((first, second), (1, 2));
    assert_eq!(w.keel.mandate(&first), w.mandate());
    assert_eq!(w.keel.mandate(&second).band_bps, 80);
    assert_eq!(
        w.keel.state(&first),
        MandateState {
            paused: false,
            day: 0,
            spent_quote: 0
        }
    );
}

#[test]
fn set_mandate_requires_treasury_auth() {
    let w = World::new();
    let mandate = w.mandate();
    w.keel.set_mandate(&w.treasury, &mandate);

    assert_eq!(
        w.env.auths(),
        std::vec![(
            w.treasury.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    w.keel.address.clone(),
                    Symbol::new(&w.env, "set_mandate"),
                    (w.treasury.clone(), mandate).into_val(&w.env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn set_mandate_rejects_treasury_mismatch() {
    let w = World::new();
    let mut mandate = w.mandate();
    mandate.treasury = Address::generate(&w.env);

    assert_eq!(w.try_set(&mandate), Err(Error::InvalidMandate));
}

type Change = std::boxed::Box<dyn Fn(&mut crate::Mandate)>;

#[test]
fn set_mandate_rejects_invalid_fields() {
    let w = World::new();
    let nine_venues = {
        let mut venues = vec![&w.env];
        for _ in 0..9 {
            venues.push_back(Venue::Soroswap(w.pair.address.clone()));
        }
        venues
    };
    let cases: std::vec::Vec<(&str, Change)> = std::vec![
        (
            "same token",
            std::boxed::Box::new(|m| m.quote = m.coin.clone())
        ),
        ("zero band", std::boxed::Box::new(|m| m.band_bps = 0)),
        (
            "band above weekend band",
            std::boxed::Box::new(|m| m.band_bps = 151)
        ),
        (
            "weekend band at 100%",
            std::boxed::Box::new(|m| m.weekend_band_bps = 10_000)
        ),
        (
            "share at 100%",
            std::boxed::Box::new(|m| m.keeper_share_bps = 10_000)
        ),
        ("zero max age", std::boxed::Box::new(|m| m.max_age_s = 0)),
        (
            "zero trade cap",
            std::boxed::Box::new(|m| m.max_trade_quote = 0)
        ),
        (
            "zero daily cap",
            std::boxed::Box::new(|m| m.daily_cap_quote = 0)
        ),
        (
            "negative keeper cap",
            std::boxed::Box::new(|m| m.keeper_cap_quote = -1)
        ),
        (
            "depeg at 100%",
            std::boxed::Box::new(|m| m.quote_depeg_bps = Some(10_000))
        ),
        (
            "gap at 100%",
            std::boxed::Box::new(|m| m.max_source_gap_bps = 10_000)
        ),
        (
            "no venues",
            std::boxed::Box::new(|m| m.venues = vec![&m.venues.env()])
        ),
        (
            "nine venues",
            std::boxed::Box::new(move |m| m.venues = nine_venues.clone())
        ),
    ];
    for (name, change) in cases {
        let mut mandate = w.mandate();
        change(&mut mandate);
        assert_eq!(w.try_set(&mandate), Err(Error::InvalidMandate), "{name}");
    }
}

#[test]
fn set_mandate_accepts_zero_keeper_cap_and_no_optional_checks() {
    let w = World::new();
    let id = w.set_with(|m| {
        m.keeper_cap_quote = 0;
        m.quote_depeg_bps = None;
        m.cross_feed = crate::CrossFeed::Off;
        m.band_bps = 150;
    });
    assert_eq!(w.keel.mandate(&id).keeper_cap_quote, 0);
}

#[test]
fn set_mandate_rejects_venue_with_foreign_token() {
    let w = World::new();
    let other = new_token(&w.env);
    let foreign = w.env.register(SoroswapPair, (&w.coin.address, &other));
    let mut mandate = w.mandate();
    mandate.venues.push_back(Venue::Soroswap(foreign));

    assert_eq!(w.try_set(&mandate), Err(Error::InvalidVenue));
}

#[test]
fn set_mandate_rejects_token_without_7_decimals() {
    let w = World::new();
    let mut mandate = w.mandate();
    mandate.coin = w.env.register(SixDecimalToken, ());

    assert_eq!(w.try_set(&mandate), Err(Error::InvalidMandate));
}

#[test]
fn set_mandate_rejects_feed_without_14_decimals() {
    let w = World::new();
    let eight = w.env.register(MockReflector, (8u32,));
    let mut mandate = w.mandate();
    mandate.cross_feed = crate::CrossFeed::On(crate::Feed {
        oracle: eight,
        symbol: symbol_short!("EURC"),
    });

    assert_eq!(w.try_set(&mandate), Err(Error::InvalidMandate));
}

#[test]
fn update_mandate_requires_stored_treasury_auth_and_replaces_fields() {
    let w = World::new();
    let id = w.set();
    let mut changed = w.mandate();
    changed.band_bps = 25;
    changed.venues = vec![&w.env, Venue::AquariusCp(w.aqua.address.clone())];

    w.keel.update_mandate(&id, &changed);

    assert_eq!(
        w.env.auths(),
        std::vec![(
            w.treasury.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    w.keel.address.clone(),
                    Symbol::new(&w.env, "update_mandate"),
                    (id, changed.clone()).into_val(&w.env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
    assert_eq!(w.keel.mandate(&id), changed);
}

#[test]
fn update_mandate_validates_like_set_mandate() {
    let w = World::new();
    let id = w.set();
    let mut bad = w.mandate();
    bad.band_bps = 0;

    assert_eq!(
        super::unwrap_contract_error(w.keel.try_update_mandate(&id, &bad)),
        Err(Error::InvalidMandate)
    );
}

#[test]
fn update_mandate_cannot_move_to_another_treasury() {
    let w = World::new();
    let id = w.set();
    let mut moved = w.mandate();
    moved.treasury = Address::generate(&w.env);

    assert_eq!(
        super::unwrap_contract_error(w.keel.try_update_mandate(&id, &moved)),
        Err(Error::InvalidMandate)
    );
    assert_eq!(w.keel.mandate(&id).treasury, w.treasury);
}

#[test]
fn unknown_id_is_not_found() {
    let w = World::new();
    let id = w.set();
    let missing = id + 1;
    use super::unwrap_contract_error as unwrap;

    assert_eq!(
        unwrap(w.keel.try_update_mandate(&missing, &w.mandate())),
        Err(Error::NotFound)
    );
    assert_eq!(unwrap(w.keel.try_pause(&missing)), Err(Error::NotFound));
    assert_eq!(unwrap(w.keel.try_resume(&missing)), Err(Error::NotFound));
    assert_eq!(unwrap(w.keel.try_mandate(&missing)), Err(Error::NotFound));
    assert_eq!(unwrap(w.keel.try_state(&missing)), Err(Error::NotFound));
    assert_eq!(w.try_status(missing), Err(Error::NotFound));
    assert_eq!(
        w.try_rebalance(missing, 0, Side::Buy, UNIT, 1),
        Err(Error::NotFound)
    );
}

#[test]
fn pause_blocks_rebalance_and_resume_restores_it() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);

    w.keel.pause(&id);
    assert!(w.keel.state(&id).paused);
    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Buy, amount, out),
        Err(Error::Paused)
    );

    w.keel.resume(&id);
    assert!(!w.keel.state(&id).paused);
    assert!(w.try_rebalance(id, AQUA, Side::Buy, amount, out).is_ok());
}

#[test]
fn pause_and_resume_require_treasury_auth() {
    let w = World::new();
    let id = w.set();
    let stranger = Address::generate(&w.env);
    let as_signer = |signer: &Address, name: &'static str| {
        w.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &w.keel.address,
                fn_name: name,
                args: (id,).into_val(&w.env),
                sub_invokes: &[],
            },
        }]);
    };

    as_signer(&stranger, "pause");
    assert_eq!(w.keel.try_pause(&id), Err(Err(InvokeError::Abort)));
    assert!(!w.keel.state(&id).paused);

    as_signer(&w.treasury, "pause");
    w.keel.pause(&id);
    assert!(w.keel.state(&id).paused);

    as_signer(&stranger, "resume");
    assert_eq!(w.keel.try_resume(&id), Err(Err(InvokeError::Abort)));
    as_signer(&w.treasury, "resume");
    w.keel.resume(&id);
    assert!(!w.keel.state(&id).paused);
}
