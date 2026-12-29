use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contractclient, symbol_short,
    token::TokenClient,
    vec, Address, Env, IntoVal, Vec,
};

use crate::{
    math::{mul_div_ceil, mul_div_floor, sub},
    Error, Mandate, Side, Venue,
};

const SOROSWAP_FEE_NUMERATOR: i128 = 3;
const SOROSWAP_FEE_DENOMINATOR: i128 = 1_000;

#[allow(dead_code)] // declares the interface for the generated client only
#[contractclient(name = "SoroswapPairClient")]
pub trait SoroswapPair {
    fn token_0(env: Env) -> Address;
    fn token_1(env: Env) -> Address;
    fn get_reserves(env: Env) -> (i128, i128);
    fn swap(env: Env, amount_0_out: i128, amount_1_out: i128, to: Address);
}

#[allow(dead_code)] // declares the interface for the generated client only
#[contractclient(name = "AquariusPoolClient")]
pub trait AquariusPool {
    fn get_tokens(env: Env) -> Vec<Address>;
    fn get_reserves(env: Env) -> Vec<u128>;
    fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128;
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Reserves {
    pub coin: i128,
    pub quote: i128,
}

/// A venue whose two tokens were matched against the mandate's coin and quote.
pub(crate) struct Pool {
    venue: Venue,
    coin_idx: u32,
}

impl Pool {
    pub(crate) fn open(
        env: &Env,
        venue: &Venue,
        coin: &Address,
        quote: &Address,
    ) -> Result<Self, Error> {
        let (token_0, token_1) = match venue {
            Venue::Soroswap(pair) => {
                let pair = SoroswapPairClient::new(env, pair);
                (pair.token_0(), pair.token_1())
            }
            Venue::AquariusCp(pool) => {
                let tokens = AquariusPoolClient::new(env, pool).get_tokens();
                if tokens.len() != 2 {
                    return Err(Error::InvalidVenue);
                }
                (tokens.get_unchecked(0), tokens.get_unchecked(1))
            }
        };
        let coin_idx = if token_0 == *coin && token_1 == *quote {
            0
        } else if token_0 == *quote && token_1 == *coin {
            1
        } else {
            return Err(Error::InvalidVenue);
        };
        Ok(Pool {
            venue: venue.clone(),
            coin_idx,
        })
    }

    pub(crate) fn reserves(&self, env: &Env) -> Result<Reserves, Error> {
        let (reserve_0, reserve_1) = match &self.venue {
            Venue::Soroswap(pair) => SoroswapPairClient::new(env, pair).get_reserves(),
            Venue::AquariusCp(pool) => {
                let reserves = AquariusPoolClient::new(env, pool).get_reserves();
                let at = |i| reserves.get(i).ok_or(Error::InvalidVenue).and_then(to_i128);
                (at(0)?, at(1)?)
            }
        };
        let (coin, quote) = if self.coin_idx == 0 {
            (reserve_0, reserve_1)
        } else {
            (reserve_1, reserve_0)
        };
        if coin <= 0 || quote <= 0 {
            return Err(Error::EmptyVenue);
        }
        Ok(Reserves { coin, quote })
    }

    /// Pulls `amount_in` from the treasury through its allowance, swaps it on the venue at the
    /// reserves read in `before` and returns the output as measured in this contract's balance.
    pub(crate) fn swap(
        &self,
        env: &Env,
        mandate: &Mandate,
        before: &Reserves,
        side: Side,
        amount_in: i128,
        min_out: i128,
    ) -> Result<i128, Error> {
        let (token_in, token_out, in_idx) = match side {
            Side::Buy => (&mandate.quote, &mandate.coin, 1 - self.coin_idx),
            Side::Sell => (&mandate.coin, &mandate.quote, self.coin_idx),
        };
        let this = env.current_contract_address();
        let input = TokenClient::new(env, token_in);
        let output = TokenClient::new(env, token_out);
        let held_out = output.balance(&this);
        let expected = match &self.venue {
            Venue::Soroswap(pair) => {
                let (reserve_in, reserve_out) = match side {
                    Side::Buy => (before.quote, before.coin),
                    Side::Sell => (before.coin, before.quote),
                };
                // a V2 pair pays only what it is asked, so ask for the whole curve output
                let curve_out = soroswap_out(amount_in, reserve_in, reserve_out)?;
                if curve_out < min_out {
                    return Err(Error::ShortOutput);
                }
                input.transfer_from(&this, &mandate.treasury, pair, &amount_in);
                let (out_0, out_1) = if in_idx == 0 {
                    (0, curve_out)
                } else {
                    (curve_out, 0)
                };
                SoroswapPairClient::new(env, pair).swap(&out_0, &out_1, &this);
                curve_out
            }
            Venue::AquariusCp(pool) => {
                let held = input.balance(&this);
                input.transfer_from(&this, &mandate.treasury, &this, &amount_in);
                authorize_pull(env, token_in, pool, amount_in);
                AquariusPoolClient::new(env, pool).swap(
                    &this,
                    &in_idx,
                    &(1 - in_idx),
                    &to_u128(amount_in)?,
                    &to_u128(min_out)?,
                );
                // inventory parked here for the pool to pull must not stay behind
                if input.balance(&this) != held {
                    return Err(Error::InputNotSpent);
                }
                min_out
            }
        };
        // the venue's own report is not trusted; only the balance change counts
        let out = sub(output.balance(&this), held_out)?;
        if out < expected {
            return Err(Error::ShortOutput);
        }
        Ok(out)
    }
}

/// Output a Soroswap pair accepts for `amount_in`: its 0.3% fee is rounded up on the input.
fn soroswap_out(amount_in: i128, reserve_in: i128, reserve_out: i128) -> Result<i128, Error> {
    let fee = mul_div_ceil(amount_in, SOROSWAP_FEE_NUMERATOR, SOROSWAP_FEE_DENOMINATOR)?;
    let net = sub(amount_in, fee)?;
    let denominator = reserve_in.checked_add(net).ok_or(Error::Overflow)?;
    mul_div_floor(net, reserve_out, denominator)
}

/// Authorizes the one transfer an Aquarius pool invokes to pull its input from this contract.
fn authorize_pull(env: &Env, token: &Address, pool: &Address, amount: i128) {
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: symbol_short!("transfer"),
                args: (env.current_contract_address(), pool.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
}

fn to_i128(value: u128) -> Result<i128, Error> {
    i128::try_from(value).map_err(|_| Error::Overflow)
}

fn to_u128(value: i128) -> Result<u128, Error> {
    u128::try_from(value).map_err(|_| Error::InvalidAmount)
}
