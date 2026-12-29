#![cfg(test)]
extern crate std;

use crate::{CrossFeed, Error, Feed, Keel, KeelClient, Mandate, Receipt, Side, Venue, VenueStatus};
use keel_mock_aquarius::{MockAquariusPool, MockAquariusPoolClient};
use keel_mock_reflector::{MockReflector, MockReflectorClient};
use keel_mock_soroswap::{SoroswapPair, SoroswapPairClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, Symbol,
};

mod adversarial;
mod doubles;
mod mandate;
mod oracle;
mod prop;
mod rebalance;
mod rules;

pub(crate) const P: i128 = 100_000_000_000_000;
pub(crate) const BPS: i128 = 10_000;
pub(crate) const UNIT: i128 = 10_000_000;
pub(crate) const EUR: i128 = 107_040_000_000_000;
pub(crate) const USDC: i128 = P;
pub(crate) const EURC: i128 = 106_640_000_000_000;
pub(crate) const WEDNESDAY_NOON: u64 = 1_797_422_400;
pub(crate) const DAY: u64 = 86_400;
pub(crate) const POOL_COIN: i128 = 100_000 * UNIT;
pub(crate) const TREASURY_FUNDS: i128 = 1_000_000 * UNIT;
pub(crate) const PAIR: u32 = 0;
pub(crate) const AQUA: u32 = 1;
pub(crate) const AQUA_FEE_BPS: u32 = 10;
pub(crate) const MAX_AGE: u64 = 900;

pub(crate) fn eur() -> Symbol {
    symbol_short!("EUR")
}

pub(crate) fn usdc() -> Symbol {
    symbol_short!("USDC")
}

pub(crate) fn eurc() -> Symbol {
    symbol_short!("EURC")
}

/// Fee model of each venue type, matching the test doubles to the unit.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Model {
    Soroswap,
    Aquarius(u32),
}

impl Model {
    /// Returns `(out, reserve_in_after, reserve_out_after)` for `amount_in`.
    pub(crate) fn swap(
        self,
        reserve_in: i128,
        reserve_out: i128,
        amount_in: i128,
    ) -> (i128, i128, i128) {
        match self {
            Model::Soroswap => {
                let net = amount_in - (amount_in * 3 + 999) / 1_000;
                let out = reserve_out * net / (reserve_in + net);
                (out, reserve_in + amount_in, reserve_out - out)
            }
            Model::Aquarius(fee_bps) => {
                let fee = (amount_in * i128::from(fee_bps) + BPS - 1) / BPS;
                let net = amount_in - fee;
                let out = reserve_out * net / (reserve_in + net);
                (out, reserve_in + amount_in - fee / 2, reserve_out - out)
            }
        }
    }
}

pub(crate) struct World<'a> {
    pub env: Env,
    pub keel: KeelClient<'a>,
    pub coin: TokenClient<'a>,
    pub quote: TokenClient<'a>,
    pub fx: MockReflectorClient<'a>,
    pub cex: MockReflectorClient<'a>,
    pub pair: SoroswapPairClient<'a>,
    pub aqua: MockAquariusPoolClient<'a>,
    pub treasury: Address,
    pub keeper: Address,
}

impl<'a> World<'a> {
    /// Both venues start 180 bps below fair, so a buy is the valid side.
    pub fn new() -> Self {
        Self::with_pools(-180, -180)
    }

    pub fn with_pools(pair_dev_bps: i128, aqua_dev_bps: i128) -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        env.ledger().with_mut(|l| {
            l.timestamp = WEDNESDAY_NOON;
            l.sequence_number = 1_000;
        });
        let coin = new_token(&env);
        let quote = new_token(&env);
        let fx = MockReflectorClient::new(&env, &env.register(MockReflector, (14u32,)));
        let cex = MockReflectorClient::new(&env, &env.register(MockReflector, (14u32,)));
        let pair = SoroswapPairClient::new(&env, &env.register(SoroswapPair, (&coin, &quote)));
        let aqua = MockAquariusPoolClient::new(
            &env,
            &env.register(MockAquariusPool, (&coin, &quote, AQUA_FEE_BPS)),
        );
        let keel = KeelClient::new(&env, &env.register(Keel, ()));
        let w = World {
            coin: TokenClient::new(&env, &coin),
            quote: TokenClient::new(&env, &quote),
            treasury: Address::generate(&env),
            keeper: Address::generate(&env),
            fx,
            cex,
            pair,
            aqua,
            keel,
            env,
        };
        w.set_prices(EUR, USDC, EURC);
        w.seed_pair(pair_dev_bps);
        w.seed_aqua(aqua_dev_bps);
        w.mint(&w.coin, &w.treasury, TREASURY_FUNDS);
        w.mint(&w.quote, &w.treasury, TREASURY_FUNDS);
        w.approve(TREASURY_FUNDS);
        w
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn set_prices(&self, eur_price: i128, usdc_price: i128, eurc_price: i128) {
        let now = self.now();
        self.fx.set_price(&eur(), &eur_price, &now);
        self.cex.set_price(&usdc(), &usdc_price, &now);
        self.cex.set_price(&eurc(), &eurc_price, &now);
    }

    /// Moves the ledger clock and refreshes every price at the new time.
    pub fn advance(&self, seconds: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += seconds;
            l.sequence_number += 1;
        });
        self.set_prices(EUR, USDC, EURC);
    }

    pub fn mint(&self, token: &TokenClient, to: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &token.address).mint(to, &amount);
    }

    pub fn approve(&self, amount: i128) {
        let until = self.env.ledger().sequence() + 100_000;
        for token in [&self.coin, &self.quote] {
            token.approve(&self.treasury, &self.keel.address, &amount, &until);
        }
    }

    fn seed_pair(&self, dev_bps: i128) {
        let provider = Address::generate(&self.env);
        let quote = pool_quote(dev_bps);
        self.mint(&self.coin, &provider, POOL_COIN);
        self.mint(&self.quote, &provider, quote);
        let (amount_0, amount_1) = if self.pair.token_0() == self.coin.address {
            (POOL_COIN, quote)
        } else {
            (quote, POOL_COIN)
        };
        self.pair.deposit(&provider, &amount_0, &amount_1);
    }

    fn seed_aqua(&self, dev_bps: i128) {
        let provider = Address::generate(&self.env);
        let quote = pool_quote(dev_bps);
        self.mint(&self.coin, &provider, POOL_COIN);
        self.mint(&self.quote, &provider, quote);
        let amounts = if self.aqua.get_tokens().get(0).unwrap() == self.coin.address {
            vec![&self.env, POOL_COIN as u128, quote as u128]
        } else {
            vec![&self.env, quote as u128, POOL_COIN as u128]
        };
        self.aqua.deposit(&provider, &amounts);
    }

    pub fn mandate(&self) -> Mandate {
        Mandate {
            treasury: self.treasury.clone(),
            coin: self.coin.address.clone(),
            quote: self.quote.address.clone(),
            fx_feed: Feed {
                oracle: self.fx.address.clone(),
                symbol: eur(),
            },
            quote_feed: Feed {
                oracle: self.cex.address.clone(),
                symbol: usdc(),
            },
            cross_feed: CrossFeed::On(Feed {
                oracle: self.cex.address.clone(),
                symbol: eurc(),
            }),
            max_age_s: MAX_AGE,
            max_source_gap_bps: 75,
            quote_depeg_bps: Some(50),
            band_bps: 50,
            weekend_band_bps: 150,
            max_trade_quote: 2_000 * UNIT,
            daily_cap_quote: 5_000 * UNIT,
            keeper_share_bps: 2_000,
            keeper_cap_quote: 100 * UNIT,
            venues: vec![
                &self.env,
                Venue::Soroswap(self.pair.address.clone()),
                Venue::AquariusCp(self.aqua.address.clone()),
            ],
        }
    }

    pub fn set(&self) -> u32 {
        self.keel.set_mandate(&self.treasury, &self.mandate())
    }

    pub fn set_with(&self, change: impl FnOnce(&mut Mandate)) -> u32 {
        let mut mandate = self.mandate();
        change(&mut mandate);
        self.keel.set_mandate(&self.treasury, &mandate)
    }

    pub fn try_set(&self, mandate: &Mandate) -> Result<u32, Error> {
        unwrap_contract_error(self.keel.try_set_mandate(&self.treasury, mandate))
    }

    pub fn try_rebalance(
        &self,
        id: u32,
        venue: u32,
        side: Side,
        amount_in: i128,
        min_out: i128,
    ) -> Result<Receipt, Error> {
        unwrap_contract_error(self.keel.try_rebalance(
            &self.keeper,
            &id,
            &venue,
            &side,
            &amount_in,
            &min_out,
        ))
    }

    pub fn try_status(&self, id: u32) -> Result<soroban_sdk::Vec<VenueStatus>, Error> {
        unwrap_contract_error(self.keel.try_status(&id))
    }

    pub fn model(&self, venue: u32) -> Model {
        if venue == PAIR {
            Model::Soroswap
        } else {
            Model::Aquarius(AQUA_FEE_BPS)
        }
    }

    /// Returns `(reserve_coin, reserve_quote)` of a fixture venue.
    pub fn reserves(&self, venue: u32) -> (i128, i128) {
        if venue == PAIR {
            let (r0, r1) = self.pair.get_reserves();
            if self.pair.token_0() == self.coin.address {
                (r0, r1)
            } else {
                (r1, r0)
            }
        } else {
            let r = self.aqua.get_reserves();
            let (r0, r1) = (r.get(0).unwrap() as i128, r.get(1).unwrap() as i128);
            if self.aqua.get_tokens().get(0).unwrap() == self.coin.address {
                (r0, r1)
            } else {
                (r1, r0)
            }
        }
    }

    /// Largest input that leaves the venue at most `target_bps` from `fair` (on the side the
    /// trade moves toward), with the venue's exact output for it.
    pub fn size(&self, venue: u32, side: Side, target_bps: i128) -> (i128, i128) {
        let (rc, rq) = self.reserves(venue);
        size_to(self.model(venue), rc, rq, side, EUR * P / USDC, target_bps)
    }

    pub fn balances(&self, who: &Address) -> (i128, i128) {
        (self.coin.balance(who), self.quote.balance(who))
    }

    pub fn assert_keel_empty(&self) {
        assert_eq!(self.balances(&self.keel.address), (0, 0));
    }
}

pub(crate) fn new_token(env: &Env) -> Address {
    env.register_stellar_asset_contract_v2(Address::generate(env))
        .address()
}

/// Quote reserve that puts `POOL_COIN` at `dev_bps` from the fixture fair price.
pub(crate) fn pool_quote(dev_bps: i128) -> i128 {
    POOL_COIN * EUR / P * (BPS + dev_bps) / BPS
}

pub(crate) fn unwrap_contract_error<T, C>(
    result: Result<Result<T, C>, Result<Error, soroban_sdk::InvokeError>>,
) -> Result<T, Error> {
    match result {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(_)) => panic!("return value did not convert"),
        Err(Ok(error)) => Err(error),
        Err(Err(error)) => panic!("unexpected host error: {error:?}"),
    }
}

/// Bisects the largest input whose post-trade spot stays within `target_bps` of `fair`:
/// at or below for a buy, at or above for a sell.
pub(crate) fn size_to(
    model: Model,
    rc: i128,
    rq: i128,
    side: Side,
    fair: i128,
    target_bps: i128,
) -> (i128, i128) {
    let within = |amount: i128| -> bool {
        let (coin_after, quote_after) = match side {
            Side::Buy => {
                let (_, q, c) = model.swap(rq, rc, amount);
                (c, q)
            }
            Side::Sell => {
                let (_, c, q) = model.swap(rc, rq, amount);
                (c, q)
            }
        };
        let spot = quote_after * P * BPS;
        let bound = fair * (BPS + target_bps) * coin_after;
        match side {
            Side::Buy => spot <= bound,
            Side::Sell => spot >= bound,
        }
    };
    let (mut lo, mut hi) = (
        0i128,
        match side {
            Side::Buy => rq,
            Side::Sell => rc,
        },
    );
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if within(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let out = match side {
        Side::Buy => model.swap(rq, rc, lo).0,
        Side::Sell => model.swap(rc, rq, lo).0,
    };
    (lo, out)
}
