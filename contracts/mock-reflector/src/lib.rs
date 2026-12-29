#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

/// Reflector asset key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Reflector price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Decimals,
    Price(Symbol),
}

/// Test feed with the Reflector read interface. Prices are set directly and never expire.
#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn __constructor(env: Env, decimals: u32) {
        env.storage().instance().set(&DataKey::Decimals, &decimals);
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Decimals).unwrap()
    }

    pub fn set_price(env: Env, symbol: Symbol, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&DataKey::Price(symbol), &PriceData { price, timestamp });
    }

    pub fn clear_price(env: Env, symbol: Symbol) {
        env.storage().instance().remove(&DataKey::Price(symbol));
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(symbol) => env.storage().instance().get(&DataKey::Price(symbol)),
            Asset::Stellar(_) => None,
        }
    }
}
