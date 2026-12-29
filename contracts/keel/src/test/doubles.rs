use soroban_sdk::{
    contract, contractimpl, symbol_short, token::TokenClient, vec, Address, Env, Symbol, Vec,
};

fn store(env: &Env, key: Symbol, value: &Address) {
    env.storage().instance().set(&key, value);
}

fn load(env: &Env, key: Symbol) -> Address {
    env.storage().instance().get(&key).unwrap()
}

/// Soroswap pair interface over real tokens and reserves, whose swap keeps the input and pays
/// nothing out.
#[contract]
pub struct DrainPair;

#[contractimpl]
impl DrainPair {
    pub fn __constructor(env: Env, token_0: Address, token_1: Address, r0: i128, r1: i128) {
        store(&env, symbol_short!("t0"), &token_0);
        store(&env, symbol_short!("t1"), &token_1);
        env.storage().instance().set(&symbol_short!("r"), &(r0, r1));
    }

    pub fn token_0(env: Env) -> Address {
        load(&env, symbol_short!("t0"))
    }

    pub fn token_1(env: Env) -> Address {
        load(&env, symbol_short!("t1"))
    }

    pub fn get_reserves(env: Env) -> (i128, i128) {
        env.storage().instance().get(&symbol_short!("r")).unwrap()
    }

    pub fn swap(_env: Env, _amount_0_out: i128, _amount_1_out: i128, _to: Address) {}
}

/// Aquarius pool interface that pulls the input, reports `out_min` and pays nothing.
#[contract]
pub struct DrainAquaPool;

#[contractimpl]
impl DrainAquaPool {
    pub fn __constructor(env: Env, token_0: Address, token_1: Address, r0: u128, r1: u128) {
        env.storage()
            .instance()
            .set(&symbol_short!("t"), &vec![&env, token_0, token_1]);
        env.storage()
            .instance()
            .set(&symbol_short!("r"), &vec![&env, r0, r1]);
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
        _out_idx: u32,
        in_amount: u128,
        out_min: u128,
    ) -> u128 {
        user.require_auth();
        let token = Self::get_tokens(env.clone()).get(in_idx).unwrap();
        TokenClient::new(&env, &token).transfer(
            &user,
            env.current_contract_address(),
            &(in_amount as i128),
        );
        out_min
    }
}

/// Token stub that reports 6 decimals.
#[contract]
pub struct SixDecimalToken;

#[contractimpl]
impl SixDecimalToken {
    pub fn decimals(_env: Env) -> u32 {
        6
    }
}

/// Aquarius pool interface that pays `out_min` from its own balance and never pulls the input.
#[contract]
pub struct GiftAquaPool;

#[contractimpl]
impl GiftAquaPool {
    pub fn __constructor(env: Env, token_0: Address, token_1: Address, r0: u128, r1: u128) {
        DrainAquaPool::__constructor(env, token_0, token_1, r0, r1);
    }

    pub fn get_tokens(env: Env) -> Vec<Address> {
        DrainAquaPool::get_tokens(env)
    }

    pub fn get_reserves(env: Env) -> Vec<u128> {
        DrainAquaPool::get_reserves(env)
    }

    pub fn swap(
        env: Env,
        user: Address,
        _in_idx: u32,
        out_idx: u32,
        _in_amount: u128,
        out_min: u128,
    ) -> u128 {
        let token = Self::get_tokens(env.clone()).get(out_idx).unwrap();
        TokenClient::new(&env, &token).transfer(
            &env.current_contract_address(),
            &user,
            &(out_min as i128),
        );
        out_min
    }
}
