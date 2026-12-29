#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient, vec,
    Address, Env, Vec,
};

const FEE_DENOMINATOR: u128 = 10_000;
// the live pools keep half of every fee as a protocol fee outside the reserves
const PROTOCOL_FEE_DIVISOR: u128 = 2;

/// Error codes match the Aquarius pool contract.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PoolError {
    OutMinNotSatisfied = 2006,
    CannotSwapSameToken = 2007,
    InTokenOutOfBounds = 2008,
    OutTokenOutOfBounds = 2009,
    EmptyPool = 2010,
    ZeroAmount = 2018,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Tokens,
    Reserves,
    FeeFraction,
}

/// Constant-product pool with the Aquarius swap interface and fee math: the fee is
/// `ceil(in * fee_fraction / 10_000)` and the output is
/// `floor(r_out * (in - fee) / (r_in + in - fee))`. Tokens are stored sorted.
#[contract]
pub struct MockAquariusPool;

#[contractimpl]
impl MockAquariusPool {
    pub fn __constructor(env: Env, token_a: Address, token_b: Address, fee_fraction: u32) {
        let tokens = if token_a < token_b {
            vec![&env, token_a, token_b]
        } else {
            vec![&env, token_b, token_a]
        };
        let storage = env.storage().instance();
        storage.set(&DataKey::Tokens, &tokens);
        storage.set(&DataKey::Reserves, &vec![&env, 0u128, 0u128]);
        storage.set(&DataKey::FeeFraction, &fee_fraction);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&DataKey::Tokens).unwrap()
    }

    pub fn get_reserves(env: Env) -> Vec<u128> {
        env.storage().instance().get(&DataKey::Reserves).unwrap()
    }

    pub fn get_fee_fraction(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::FeeFraction).unwrap()
    }

    /// Adds `amounts` (in token order) to the reserves without minting shares.
    pub fn deposit(env: Env, user: Address, amounts: Vec<u128>) {
        user.require_auth();
        let tokens = Self::get_tokens(env.clone());
        let mut reserves = Self::get_reserves(env.clone());
        let this = env.current_contract_address();
        for i in 0..2 {
            let amount = amounts.get(i).unwrap();
            TokenClient::new(&env, &tokens.get(i).unwrap()).transfer(
                &user,
                &this,
                &i128::try_from(amount).unwrap(),
            );
            reserves.set(i, reserves.get(i).unwrap() + amount);
        }
        env.storage().instance().set(&DataKey::Reserves, &reserves);
    }

    pub fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
        let reserves = Self::get_reserves(env.clone());
        check_indexes(&env, in_idx, out_idx);
        quote(&env, &reserves, in_idx, out_idx, in_amount).0
    }

    /// Pulls `in_amount` from `user` with a plain transfer, so a contract `user` must
    /// pre-authorize that transfer.
    pub fn swap(
        env: Env,
        user: Address,
        in_idx: u32,
        out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        check_indexes(&env, in_idx, out_idx);
        let tokens = Self::get_tokens(env.clone());
        let mut reserves = Self::get_reserves(env.clone());
        let (out, fee) = quote(&env, &reserves, in_idx, out_idx, in_amount);
        if out < out_min {
            panic_with_error!(&env, PoolError::OutMinNotSatisfied);
        }

        let this = env.current_contract_address();
        TokenClient::new(&env, &tokens.get(in_idx).unwrap()).transfer(
            &user,
            &this,
            &i128::try_from(in_amount).unwrap(),
        );
        TokenClient::new(&env, &tokens.get(out_idx).unwrap()).transfer(
            &this,
            &user,
            &i128::try_from(out).unwrap(),
        );

        let kept = in_amount - fee / PROTOCOL_FEE_DIVISOR;
        reserves.set(in_idx, reserves.get(in_idx).unwrap() + kept);
        reserves.set(out_idx, reserves.get(out_idx).unwrap() - out);
        env.storage().instance().set(&DataKey::Reserves, &reserves);
        out
    }
}

fn check_indexes(env: &Env, in_idx: u32, out_idx: u32) {
    if in_idx == out_idx {
        panic_with_error!(env, PoolError::CannotSwapSameToken);
    }
    if in_idx > 1 {
        panic_with_error!(env, PoolError::InTokenOutOfBounds);
    }
    if out_idx > 1 {
        panic_with_error!(env, PoolError::OutTokenOutOfBounds);
    }
}

fn quote(
    env: &Env,
    reserves: &Vec<u128>,
    in_idx: u32,
    out_idx: u32,
    in_amount: u128,
) -> (u128, u128) {
    if in_amount == 0 {
        panic_with_error!(env, PoolError::ZeroAmount);
    }
    let reserve_in = reserves.get(in_idx).unwrap();
    let reserve_out = reserves.get(out_idx).unwrap();
    if reserve_in == 0 || reserve_out == 0 {
        panic_with_error!(env, PoolError::EmptyPool);
    }
    let fee_fraction = u128::from(MockAquariusPool::get_fee_fraction(env.clone()));
    let fee = (in_amount * fee_fraction).div_ceil(FEE_DENOMINATOR);
    let net_in = in_amount - fee;
    (reserve_out * net_in / (reserve_in + net_in), fee)
}

mod test;
