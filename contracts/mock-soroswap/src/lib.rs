#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env,
};

const FEE_DENOMINATOR: i128 = 1_000;
const FEE_NUMERATOR: i128 = 3;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PairError {
    SameToken = 201,
    InvalidAmount = 202,
    UnknownToken = 203,
    InsufficientLiquidity = 204,
    InsufficientInput = 206,
    InsufficientOutput = 207,
    InvariantViolated = 209,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Token0,
    Token1,
    Reserve0,
    Reserve1,
}

/// Constant-product pair with the Soroswap (Uniswap V2) pair interface and a 0.3 percent fee,
/// rounded up on the input as the Soroswap pair rounds it. Tokens are stored sorted, so
/// `token_0 < token_1`.
#[contract]
pub struct SoroswapPair;

#[contractimpl]
impl SoroswapPair {
    pub fn __constructor(env: Env, token_a: Address, token_b: Address) {
        if token_a == token_b {
            panic_with_error!(&env, PairError::SameToken);
        }
        let (token_0, token_1) = if token_a < token_b {
            (token_a, token_b)
        } else {
            (token_b, token_a)
        };
        let storage = env.storage().instance();
        storage.set(&DataKey::Token0, &token_0);
        storage.set(&DataKey::Token1, &token_1);
    }

    pub fn token_0(env: Env) -> Address {
        read_tokens(&env).0
    }

    pub fn token_1(env: Env) -> Address {
        read_tokens(&env).1
    }

    /// Returns `(reserve_0, reserve_1)`, which equal the pair's balances after every call.
    pub fn get_reserves(env: Env) -> (i128, i128) {
        read_reserves(&env)
    }

    /// Adds liquidity without minting shares.
    pub fn deposit(env: Env, provider: Address, amount_0: i128, amount_1: i128) {
        provider.require_auth();
        if amount_0 <= 0 || amount_1 <= 0 {
            panic_with_error!(&env, PairError::InvalidAmount);
        }
        let (token_0, token_1) = read_tokens(&env);
        let this = env.current_contract_address();
        TokenClient::new(&env, &token_0).transfer(&provider, &this, &amount_0);
        TokenClient::new(&env, &token_1).transfer(&provider, &this, &amount_1);
        sync_reserves(&env, &token_0, &token_1);
    }

    /// Sends the requested outputs to `to`, then requires the input already transferred to the
    /// pair to keep the fee-adjusted constant product from decreasing. Needs no authorization.
    pub fn swap(env: Env, amount_0_out: i128, amount_1_out: i128, to: Address) {
        if amount_0_out < 0 || amount_1_out < 0 {
            panic_with_error!(&env, PairError::InvalidAmount);
        }
        if amount_0_out == 0 && amount_1_out == 0 {
            panic_with_error!(&env, PairError::InsufficientOutput);
        }
        let (reserve_0, reserve_1) = read_reserves(&env);
        if amount_0_out >= reserve_0 || amount_1_out >= reserve_1 {
            panic_with_error!(&env, PairError::InsufficientLiquidity);
        }

        let (token_0, token_1) = read_tokens(&env);
        let this = env.current_contract_address();
        if amount_0_out > 0 {
            TokenClient::new(&env, &token_0).transfer(&this, &to, &amount_0_out);
        }
        if amount_1_out > 0 {
            TokenClient::new(&env, &token_1).transfer(&this, &to, &amount_1_out);
        }

        let balance_0 = TokenClient::new(&env, &token_0).balance(&this);
        let balance_1 = TokenClient::new(&env, &token_1).balance(&this);
        let amount_0_in = (balance_0 - (reserve_0 - amount_0_out)).max(0);
        let amount_1_in = (balance_1 - (reserve_1 - amount_1_out)).max(0);
        if amount_0_in == 0 && amount_1_in == 0 {
            panic_with_error!(&env, PairError::InsufficientInput);
        }

        let adjusted_0 = balance_0 - fee(amount_0_in);
        let adjusted_1 = balance_1 - fee(amount_1_in);
        if adjusted_0 * adjusted_1 < reserve_0 * reserve_1 {
            panic_with_error!(&env, PairError::InvariantViolated);
        }
        write_reserves(&env, balance_0, balance_1);
    }

    /// Returns the largest output `swap` accepts for `amount_in` of `token_in`:
    /// `floor(net * r_out / (r_in + net))` with `net = in - ceil(3 * in / 1000)`.
    pub fn quote(env: Env, token_in: Address, amount_in: i128) -> i128 {
        let (token_0, token_1) = read_tokens(&env);
        let (reserve_0, reserve_1) = read_reserves(&env);
        let (reserve_in, reserve_out) = if token_in == token_0 {
            (reserve_0, reserve_1)
        } else if token_in == token_1 {
            (reserve_1, reserve_0)
        } else {
            panic_with_error!(&env, PairError::UnknownToken)
        };
        let net = amount_in - fee(amount_in);
        net * reserve_out / (reserve_in + net)
    }
}

fn fee(amount_in: i128) -> i128 {
    (amount_in * FEE_NUMERATOR + FEE_DENOMINATOR - 1) / FEE_DENOMINATOR
}

fn read_tokens(env: &Env) -> (Address, Address) {
    let storage = env.storage().instance();
    (
        storage.get(&DataKey::Token0).unwrap(),
        storage.get(&DataKey::Token1).unwrap(),
    )
}

fn read_reserves(env: &Env) -> (i128, i128) {
    let storage = env.storage().instance();
    (
        storage.get(&DataKey::Reserve0).unwrap_or(0),
        storage.get(&DataKey::Reserve1).unwrap_or(0),
    )
}

fn write_reserves(env: &Env, reserve_0: i128, reserve_1: i128) {
    let storage = env.storage().instance();
    storage.set(&DataKey::Reserve0, &reserve_0);
    storage.set(&DataKey::Reserve1, &reserve_1);
}

fn sync_reserves(env: &Env, token_0: &Address, token_1: &Address) {
    let this = env.current_contract_address();
    write_reserves(
        env,
        TokenClient::new(env, token_0).balance(&this),
        TokenClient::new(env, token_1).balance(&this),
    );
}

mod test;
