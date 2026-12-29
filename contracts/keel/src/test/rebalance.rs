use super::{World, AQUA, AQUA_FEE_BPS, BPS, EUR, P, PAIR, UNIT};
use crate::{Rebalanced, Receipt, Side, Venue, VenueStatus};
use soroban_sdk::{
    events::Event,
    symbol_short,
    testutils::{AuthorizedFunction, AuthorizedInvocation, Events as _, MockAuth, MockAuthInvoke},
    IntoVal, InvokeError,
};

extern crate std;

const SHARE_BPS: i128 = 2_000;
const KEEPER_CAP: i128 = 100 * UNIT;

// The fixture quote price is exactly 1.0, so both fair roundings equal EUR.
fn dev_bps(coin: i128, quote: i128) -> i128 {
    (quote * P - EUR * coin) * BPS / (EUR * coin)
}

fn buy_payout(amount: i128, out: i128) -> (i128, i128) {
    let edge = out * EUR / P - amount;
    let bounty_quote = (edge * SHARE_BPS / BPS).min(KEEPER_CAP);
    (edge, bounty_quote * P / EUR)
}

fn sell_payout(amount: i128, out: i128) -> (i128, i128) {
    let edge = out - (amount * EUR + P - 1) / P;
    (edge, (edge * SHARE_BPS / BPS).min(KEEPER_CAP))
}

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

#[test]
fn soroswap_buy_moves_pool_toward_fair_and_pays_keeper() {
    let w = World::new();
    let id = w.set();
    let (rc, rq) = w.reserves(PAIR);
    let (amount, out) = w.size(PAIR, Side::Buy, -20);
    let treasury = w.balances(&w.treasury);

    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out);

    let (edge, bounty) = buy_payout(amount, out);
    assert_eq!(
        receipt,
        Receipt {
            amount_in: amount,
            amount_out: out,
            fair: EUR,
            s0_bps: -180,
            s1_bps: dev_bps(rc - out, rq + amount),
            edge,
            bounty,
        }
    );
    assert!(receipt.s1_bps > -50 && receipt.s1_bps <= 0);
    assert!(edge * BPS >= amount * 50 && bounty > 0);
    assert_eq!(w.reserves(PAIR), (rc - out, rq + amount));
    assert_eq!(
        w.balances(&w.treasury),
        (treasury.0 + out - bounty, treasury.1 - amount)
    );
    assert_eq!(w.balances(&w.keeper), (bounty, 0));
    w.assert_keel_empty();
}

#[test]
fn soroswap_sell_moves_pool_toward_fair_and_pays_keeper() {
    let w = World::with_pools(180, 180);
    let id = w.set();
    let (rc, rq) = w.reserves(PAIR);
    let (amount, out) = w.size(PAIR, Side::Sell, 20);
    let treasury = w.balances(&w.treasury);

    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &PAIR, &Side::Sell, &amount, &out);

    let (edge, bounty) = sell_payout(amount, out);
    assert_eq!(
        (receipt.edge, receipt.bounty, receipt.s0_bps),
        (edge, bounty, 180)
    );
    assert!(receipt.s1_bps < 50 && receipt.s1_bps >= 0);
    assert_eq!(w.reserves(PAIR), (rc + amount, rq - out));
    assert_eq!(
        w.balances(&w.treasury),
        (treasury.0 - amount, treasury.1 + out - bounty)
    );
    assert_eq!(w.balances(&w.keeper), (0, bounty));
    w.assert_keel_empty();
}

#[test]
fn aquarius_buy_with_only_keeper_auth() {
    let w = World::new();
    let id = w.set();
    let (rc, rq) = w.reserves(AQUA);
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    let treasury = w.balances(&w.treasury);
    let fee = (amount * i128::from(AQUA_FEE_BPS) + BPS - 1) / BPS;

    keeper_only(&w, id, AQUA, Side::Buy, amount, out);
    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &AQUA, &Side::Buy, &amount, &out);

    let (_, bounty) = buy_payout(amount, out);
    assert_eq!(receipt.amount_out, out);
    assert_eq!(w.reserves(AQUA), (rc - out, rq + amount - fee / 2));
    assert_eq!(
        w.balances(&w.treasury),
        (treasury.0 + out - bounty, treasury.1 - amount)
    );
    assert_eq!(w.balances(&w.keeper), (bounty, 0));
    w.assert_keel_empty();
}

#[test]
fn aquarius_sell_with_only_keeper_auth() {
    let w = World::with_pools(180, 180);
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Sell, 20);
    let treasury = w.balances(&w.treasury);

    keeper_only(&w, id, AQUA, Side::Sell, amount, out);
    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &AQUA, &Side::Sell, &amount, &out);

    let (edge, bounty) = sell_payout(amount, out);
    assert_eq!((receipt.edge, receipt.bounty), (edge, bounty));
    assert_eq!(
        w.balances(&w.treasury),
        (treasury.0 - amount, treasury.1 + out - bounty)
    );
    w.assert_keel_empty();
}

#[test]
fn soroswap_rebalance_needs_only_keeper_auth() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(PAIR, Side::Buy, -20);

    keeper_only(&w, id, PAIR, Side::Buy, amount, out);
    w.keel
        .rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out);

    w.env.mock_all_auths();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);
    w.keel
        .rebalance(&w.keeper, &id, &AQUA, &Side::Buy, &amount, &out);
    assert_eq!(
        w.env.auths(),
        std::vec![(
            w.keeper.clone(),
            AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    w.keel.address.clone(),
                    symbol_short!("rebalance"),
                    (&w.keeper, id, AQUA, Side::Buy, amount, out).into_val(&w.env),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
}

#[test]
fn rebalance_without_keeper_auth_fails() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(PAIR, Side::Buy, -20);
    w.env.mock_auths(&[]);

    assert_eq!(
        w.keel
            .try_rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out),
        Err(Err(InvokeError::Abort))
    );
}

#[test]
fn bounty_is_capped_by_keeper_cap() {
    let w = World::new();
    let id = w.set_with(|m| m.keeper_cap_quote = UNIT);
    let (amount, out) = w.size(PAIR, Side::Buy, -20);

    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out);

    assert_eq!(receipt.bounty, UNIT * P / EUR);
    assert_eq!(w.balances(&w.keeper), (UNIT * P / EUR, 0));
}

#[test]
fn zero_share_pays_no_bounty() {
    let w = World::new();
    let id = w.set_with(|m| m.keeper_share_bps = 0);
    let (amount, out) = w.size(PAIR, Side::Buy, -20);
    let treasury = w.balances(&w.treasury);

    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out);

    assert_eq!(receipt.bounty, 0);
    assert!(receipt.edge > 0);
    assert_eq!(w.balances(&w.keeper), (0, 0));
    assert_eq!(w.balances(&w.treasury).0, treasury.0 + out);
}

#[test]
fn funds_move_only_through_allowance() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(PAIR, Side::Buy, -20);
    let treasury = w.balances(&w.treasury);
    w.approve(0);

    // the Stellar Asset Contract refuses transfer_from with error 9 (allowance)
    assert_eq!(
        w.keel
            .try_rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out),
        Err(Err(InvokeError::Contract(9)))
    );
    assert_eq!(w.balances(&w.treasury), treasury);

    w.approve(amount);
    w.keel
        .rebalance(&w.keeper, &id, &PAIR, &Side::Buy, &amount, &out);
    assert_eq!(w.quote.allowance(&w.treasury, &w.keel.address), 0);
    assert_eq!(w.balances(&w.treasury).1, treasury.1 - amount);
    w.assert_keel_empty();
}

#[test]
fn emits_rebalanced_event() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);

    let receipt = w
        .keel
        .rebalance(&w.keeper, &id, &AQUA, &Side::Buy, &amount, &out);
    let emitted = w.env.events().all().filter_by_contract(&w.keel.address);

    let expected = Rebalanced {
        id,
        venue: AQUA,
        side: Side::Buy,
        amount_in: receipt.amount_in,
        amount_out: receipt.amount_out,
        fair: receipt.fair,
        s0_bps: receipt.s0_bps,
        s1_bps: receipt.s1_bps,
        edge: receipt.edge,
        bounty: receipt.bounty,
        keeper: w.keeper.clone(),
    }
    .to_xdr(&w.env, &w.keel.address);
    assert_eq!(emitted.events(), [expected].as_slice());
}

#[test]
fn status_reports_each_venue() {
    let w = World::with_pools(-180, 120);
    let id = w.set();
    let (rc_pair, rq_pair) = w.reserves(PAIR);
    let (rc_aqua, rq_aqua) = w.reserves(AQUA);

    let status = w.keel.status(&id);

    assert_eq!(
        status,
        soroban_sdk::vec![
            &w.env,
            VenueStatus {
                venue: Venue::Soroswap(w.pair.address.clone()),
                fair: EUR,
                spot: rq_pair * P / rc_pair,
                deviation_bps: -180,
                band_bps: 50,
                reserve_coin: rc_pair,
                reserve_quote: rq_pair,
            },
            VenueStatus {
                venue: Venue::AquariusCp(w.aqua.address.clone()),
                fair: EUR,
                spot: rq_aqua * P / rc_aqua,
                deviation_bps: 120,
                band_bps: 50,
                reserve_coin: rc_aqua,
                reserve_quote: rq_aqua,
            },
        ]
    );
}

#[test]
fn rebalance_fits_budget() {
    let w = World::new();
    let id = w.set();
    let (amount, out) = w.size(AQUA, Side::Buy, -20);

    w.keel
        .rebalance(&w.keeper, &id, &AQUA, &Side::Buy, &amount, &out);

    let resources = w.env.cost_estimate().resources();
    let fee = w.env.cost_estimate().fee();
    std::println!("rebalance (native contracts): {resources:?} fee {fee:?}");
    assert!(resources.instructions < 10_000_000);
}
