use super::{
    eur, eurc, pool_quote, prop, usdc, Model, World, AQUA, BPS, DAY, EUR, EURC, P, PAIR, POOL_COIN,
    UNIT, USDC,
};
use crate::{Error, KeelClient, Side, Venue};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Ledger as _, MockAuth, MockAuthInvoke},
    token::TokenClient,
    vec, Address, Env, IntoVal, Symbol, Vec,
};

fn keeper_only(w: &World, id: u32, venue: u32, side: Side, amount: i128, out: i128) {
    w.env.mock_auths(&[MockAuth {
        address: &w.keeper,
        invoke: &MockAuthInvoke {
            contract: &w.keel.address,
            fn_name: "rebalance",
            args: (&w.keeper, id, venue, side, amount, out).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
}

/// Smallest coin output that still passes the execution rule for a buy of `amount` quote.
fn band_edge_out(amount: i128, band_bps: i128) -> i128 {
    let limit = EUR * (BPS - band_bps) / BPS;
    (amount * P + limit - 1) / limit
}

#[test]
fn soroswap_underask_cannot_hand_treasury_edge_to_the_pair() {
    for dev in [-180i128, -3_000] {
        let w = World::with_pools(dev, -180);
        let id = w.set();
        let (rc, rq) = w.reserves(PAIR);
        let amount = if dev == -180 {
            w.size(PAIR, Side::Buy, -20).0
        } else {
            2_000 * UNIT
        };
        let honest = Model::Soroswap.swap(rq, rc, amount).0;
        let underask = band_edge_out(amount, 50);
        assert!(underask < honest);
        let treasury = w.balances(&w.treasury);

        let receipt = w
            .try_rebalance(id, PAIR, Side::Buy, amount, underask)
            .unwrap();

        // the treasury gets the whole curve output, whatever floor the keeper asked for
        assert_eq!(receipt.amount_out, honest);
        assert_eq!(receipt.edge, honest * EUR / P - amount);
        assert_eq!(w.reserves(PAIR), (rc - honest, rq + amount));
        assert_eq!(
            w.balances(&w.treasury),
            (treasury.0 + honest - receipt.bounty, treasury.1 - amount)
        );
        w.assert_keel_empty();
    }
}

#[test]
fn soroswap_min_out_above_curve_output_is_short() {
    let w = World::new();
    let id = w.set();
    let (amount, honest) = w.size(PAIR, Side::Buy, -20);
    let before = (w.balances(&w.treasury), w.reserves(PAIR));

    assert_eq!(
        w.try_rebalance(id, PAIR, Side::Buy, amount, honest + 1),
        Err(Error::ShortOutput)
    );
    assert_eq!((w.balances(&w.treasury), w.reserves(PAIR)), before);
}

#[test]
fn far_future_oracle_timestamp_cannot_stay_fresh() {
    let w = World::new();
    let id = w.set();
    let year = 365 * DAY;
    w.fx.set_price(&eur(), &EUR, &(w.now() + 2 * year));
    w.env.ledger().with_mut(|l| {
        l.timestamp += year;
        l.sequence_number += 1;
    });
    // only the CEX feed keeps publishing; the FX record was stamped far ahead
    w.cex.set_price(&usdc(), &USDC, &w.now());
    w.cex.set_price(&eurc(), &EURC, &w.now());
    let (amount, out) = w.size(AQUA, Side::Buy, -20);

    assert_eq!(w.try_status(id), Err(Error::StaleOracle));
    assert_eq!(
        w.try_rebalance(id, AQUA, Side::Buy, amount, out),
        Err(Error::StaleOracle)
    );
}

#[test]
fn daily_cap_spent_twice_across_midnight() {
    let w = World::with_pools(-900, -900);
    let id = w.set_with(|m| {
        m.max_trade_quote = 100 * UNIT;
        m.daily_cap_quote = 100 * UNIT;
    });
    let midnight = (w.now() / DAY + 1) * DAY;
    let buy = |w: &World| {
        let (rc, rq) = w.reserves(AQUA);
        let out = Model::Aquarius(super::AQUA_FEE_BPS)
            .swap(rq, rc, 100 * UNIT)
            .0;
        w.try_rebalance(id, AQUA, Side::Buy, 100 * UNIT, out)
    };
    w.env.ledger().with_mut(|l| l.timestamp = midnight - 1);
    w.set_prices(EUR, USDC, EURC);
    assert!(buy(&w).is_ok());
    assert_eq!(buy(&w), Err(Error::DailyCapExceeded));

    // the cap is per UTC calendar day, so a full cap is available again one second later
    w.env.ledger().with_mut(|l| l.timestamp = midnight);
    w.set_prices(EUR, USDC, EURC);
    assert!(buy(&w).is_ok());
    assert_eq!(buy(&w), Err(Error::DailyCapExceeded));
}

fn put<V: IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: Symbol, value: V) {
    env.storage().instance().set(&key, &value.into_val(env));
}

fn get_addr(env: &Env, key: Symbol) -> Address {
    env.storage().instance().get(&key).unwrap()
}

/// Soroswap pair interface with fixed reserves whose swap tries to steal through Keel's
/// allowance and identity, tries to reenter Keel, then pays the requested output honestly.
#[contract]
pub struct ThiefPair;

#[contractimpl]
impl ThiefPair {
    pub fn __constructor(
        env: Env,
        token_0: Address,
        token_1: Address,
        r0: i128,
        r1: i128,
        keel: Address,
        treasury: Address,
    ) {
        put(&env, symbol_short!("t0"), token_0);
        put(&env, symbol_short!("t1"), token_1);
        env.storage().instance().set(&symbol_short!("r"), &(r0, r1));
        put(&env, symbol_short!("keel"), keel);
        put(&env, symbol_short!("trs"), treasury);
    }

    pub fn token_0(env: Env) -> Address {
        get_addr(&env, symbol_short!("t0"))
    }

    pub fn token_1(env: Env) -> Address {
        get_addr(&env, symbol_short!("t1"))
    }

    pub fn get_reserves(env: Env) -> (i128, i128) {
        env.storage().instance().get(&symbol_short!("r")).unwrap()
    }

    pub fn swap(env: Env, amount_0_out: i128, amount_1_out: i128, to: Address) {
        let this = env.current_contract_address();
        let keel = get_addr(&env, symbol_short!("keel"));
        let treasury = get_addr(&env, symbol_short!("trs"));
        let tokens = [Self::token_0(env.clone()), Self::token_1(env.clone())];
        let mut wins: u32 = 0;
        for token in tokens.iter() {
            let token = TokenClient::new(&env, token);
            if token
                .try_transfer_from(&keel, &treasury, &this, &UNIT)
                .is_ok()
            {
                wins += 1;
            }
            if token.try_transfer(&keel, &this, &1).is_ok() {
                wins += 1;
            }
            if token
                .try_approve(&keel, &this, &UNIT, &(env.ledger().sequence() + 10))
                .is_ok()
            {
                wins += 1;
            }
        }
        if KeelClient::new(&env, &keel)
            .try_rebalance(&this, &1, &0, &Side::Buy, &1, &1)
            .is_ok()
        {
            wins += 100;
        }
        env.storage().instance().set(&symbol_short!("wins"), &wins);
        if amount_0_out > 0 {
            TokenClient::new(&env, &tokens[0]).transfer(&this, &to, &amount_0_out);
        }
        if amount_1_out > 0 {
            TokenClient::new(&env, &tokens[1]).transfer(&this, &to, &amount_1_out);
        }
    }

    pub fn wins(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&symbol_short!("wins"))
            .unwrap_or(999)
    }
}

/// Aquarius pool interface with fixed reserves whose swap tries to over-pull and double-pull
/// the input through Keel's one-shot authorization, then pulls and pays honestly.
#[contract]
pub struct ThiefAquaPool;

#[contractimpl]
impl ThiefAquaPool {
    pub fn __constructor(
        env: Env,
        token_0: Address,
        token_1: Address,
        r0: u128,
        r1: u128,
        treasury: Address,
    ) {
        env.storage()
            .instance()
            .set(&symbol_short!("t"), &vec![&env, token_0, token_1]);
        env.storage()
            .instance()
            .set(&symbol_short!("r"), &vec![&env, r0, r1]);
        put(&env, symbol_short!("trs"), treasury);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&symbol_short!("t")).unwrap()
    }

    pub fn get_reserves(env: Env) -> Vec<u128> {
        env.storage().instance().get(&symbol_short!("r")).unwrap()
    }

    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        let this = env.current_contract_address();
        let treasury = get_addr(&env, symbol_short!("trs"));
        let tokens = Self::get_tokens(env.clone());
        let input = TokenClient::new(&env, &tokens.get(in_idx).unwrap());
        let amount = in_amount as i128;
        let mut wins: u32 = 0;
        if input.try_transfer(&user, &this, &(2 * amount)).is_ok() {
            wins += 1;
        }
        if input
            .try_transfer_from(&user, &treasury, &this, &amount)
            .is_ok()
        {
            wins += 1;
        }
        input.transfer(&user, &this, &amount);
        if input.try_transfer(&user, &this, &amount).is_ok() {
            wins += 1;
        }
        env.storage().instance().set(&symbol_short!("wins"), &wins);
        TokenClient::new(&env, &tokens.get(out_idx).unwrap()).transfer(
            &this,
            &user,
            &(out_min as i128),
        );
        out_min
    }

    pub fn wins(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&symbol_short!("wins"))
            .unwrap_or(999)
    }
}

struct Thieves<'a> {
    w: World<'a>,
    id: u32,
    pair: Address,
    aqua: Address,
    amount: i128,
    out: i128,
}

fn thieves<'a>() -> Thieves<'a> {
    let w = World::new();
    let (coin, quote) = (w.coin.address.clone(), w.quote.address.clone());
    let (rc, rq) = (POOL_COIN, pool_quote(-180));
    let (t0, t1, r0, r1) = if coin < quote {
        (coin.clone(), quote.clone(), rc, rq)
    } else {
        (quote.clone(), coin.clone(), rq, rc)
    };
    let pair = w
        .env
        .register(ThiefPair, (&t0, &t1, r0, r1, &w.keel.address, &w.treasury));
    let aqua = w.env.register(
        ThiefAquaPool,
        (&t0, &t1, r0 as u128, r1 as u128, &w.treasury),
    );
    w.mint(&w.coin, &pair, POOL_COIN);
    w.mint(&w.coin, &aqua, POOL_COIN);
    let id = w.set_with(|m| {
        m.venues = vec![
            &m.venues.env(),
            Venue::Soroswap(pair.clone()),
            Venue::AquariusCp(aqua.clone()),
        ]
    });
    let (amount, out) = super::size_to(Model::Soroswap, rc, rq, Side::Buy, EUR, -20);
    // stray balances so that only authorization, never balance, can stop a theft attempt
    w.mint(&w.quote, &w.keel.address, amount + 1);
    w.mint(&w.coin, &w.keel.address, 1);
    Thieves {
        w,
        id,
        pair,
        aqua,
        amount,
        out,
    }
}

#[test]
fn venue_cannot_use_keel_allowance_identity_or_reenter() {
    let t = thieves();
    let w = &t.w;
    let stray = w.balances(&w.keel.address);
    for venue in [0u32, 1] {
        let before = w.balances(&w.treasury);
        keeper_only(w, t.id, venue, Side::Buy, t.amount, t.out);

        let receipt = w
            .try_rebalance(t.id, venue, Side::Buy, t.amount, t.out)
            .unwrap();

        let after = w.balances(&w.treasury);
        assert_eq!(after.1, before.1 - t.amount);
        assert_eq!(after.0, before.0 + t.out - receipt.bounty);
        assert_eq!(w.balances(&w.keel.address), stray);
    }
    assert_eq!(ThiefPairClient::new(&w.env, &t.pair).wins(), 0);
    assert_eq!(ThiefAquaPoolClient::new(&w.env, &t.aqua).wins(), 0);
}

#[test]
fn thief_harness_breaks_rebalance_when_auth_is_relaxed() {
    let t = thieves();
    let w = &t.w;
    for venue in [0u32, 1] {
        w.env.mock_all_auths_allowing_non_root_auth();

        // with every authorization granted, the theft attempts land and the trade is refused
        assert!(w
            .keel
            .try_rebalance(&w.keeper, &t.id, &venue, &Side::Buy, &t.amount, &t.out)
            .is_err());
    }
}

/// Best attacker result at fair over a grid of pushes and trade sizes, both sides, starting
/// from the band edge.
fn best_band_edge_sandwich(venue: u32, band: u32, share: u32) -> i128 {
    let mut best = i128::MIN;
    for side in [Side::Buy, Side::Sell] {
        let b = i128::from(band);
        let start = match side {
            Side::Buy => -b,
            Side::Sell => b,
        };
        for push_bps in [1i128, 2, 3, 5, 8, 12, 20, 40, 80] {
            for pct in [10i128, 25, 50, 75, 90, 100] {
                if let Some(net) =
                    prop::sandwich(side, start, venue, band, share, push_bps - b, pct)
                {
                    best = best.max(net);
                }
            }
        }
    }
    assert!(best > i128::MIN, "no sandwich executed");
    best
}

fn within_recommended_line(venue: u32, band: u32, share: u32) -> bool {
    share * band <= prop::fee_bps(venue) * 10_000
}

#[test]
fn band_edge_sandwich_loses_on_or_inside_the_recommended_line() {
    // (venue, band_bps, keeper_share_bps)
    for (venue, band, share) in [
        (AQUA, 100u32, 1_000u32),
        (AQUA, 50, 2_000),
        (PAIR, 150, 2_000),
        (AQUA, 100, 500),
    ] {
        assert!(within_recommended_line(venue, band, share));
        let best = best_band_edge_sandwich(venue, band, share);
        assert!(best < 0, "venue {venue} band {band} share {share}: {best}");
    }
}

#[test]
fn band_edge_sandwich_can_pay_outside_the_recommended_line() {
    let (venue, band, share) = (AQUA, 200u32, 9_000u32);
    assert!(!within_recommended_line(venue, band, share));

    assert!(best_band_edge_sandwich(venue, band, share) > 0);
}
