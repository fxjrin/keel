#![cfg(test)]

use crate::{MockAquariusPool, MockAquariusPoolClient};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env,
};

// reserves and outputs of two swaps on the testnet Circle USDC/XLM pool
// CAYBMZYJCOMMOHOGOGBK7ANIKF3JPZAL4D7SWAPVPHC4WBMOUT5DJN5B (fee fraction 30)
const USDC_RESERVE: u128 = 17_622_791_887_791;
const XLM_RESERVE: u128 = 27_216_841_011_900;

fn pool_like_testnet(env: &Env) -> (MockAquariusPoolClient<'_>, Address, Address) {
    let admin = Address::generate(env);
    let a = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let b = env.register_stellar_asset_contract_v2(admin).address();
    let pool = MockAquariusPoolClient::new(env, &env.register(MockAquariusPool, (&a, &b, 30u32)));
    let tokens = pool.get_tokens();
    let (usdc, xlm) = (tokens.get(0).unwrap(), tokens.get(1).unwrap());
    let provider = Address::generate(env);
    StellarAssetClient::new(env, &usdc).mint(&provider, &(USDC_RESERVE as i128));
    StellarAssetClient::new(env, &xlm).mint(&provider, &(XLM_RESERVE as i128));
    pool.deposit(&provider, &vec![env, USDC_RESERVE, XLM_RESERVE]);
    (pool, usdc, xlm)
}

#[test]
fn matches_the_testnet_swap_and_reserve_update() {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    let (pool, usdc, xlm) = pool_like_testnet(&env);
    let trader = Address::generate(&env);
    StellarAssetClient::new(&env, &xlm).mint(&trader, &10_000_000);

    let out = pool.swap(&trader, &1, &0, &10_000_000, &6_455_531);

    assert_eq!(out, 6_455_531);
    assert_eq!(TokenClient::new(&env, &usdc).balance(&trader), 6_455_531);
    assert_eq!(
        pool.get_reserves(),
        vec![&env, 17_622_785_432_260u128, 27_216_850_996_900u128]
    );
}

#[test]
fn reverts_below_out_min() {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    let (pool, _, xlm) = pool_like_testnet(&env);
    let trader = Address::generate(&env);
    StellarAssetClient::new(&env, &xlm).mint(&trader, &10_000_000);

    assert!(pool
        .try_swap(&trader, &1, &0, &10_000_000, &6_455_532)
        .is_err());
}
