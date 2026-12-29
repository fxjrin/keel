#![cfg(test)]

use crate::{SoroswapPair, SoroswapPairClient};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const RESERVE_IN: i128 = 1_000_000_000_000;
const RESERVE_OUT: i128 = 1_070_400_000_000;

fn seeded(env: &Env) -> (SoroswapPairClient<'_>, Address, Address) {
    env.mock_all_auths();
    let a = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    let b = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    let pair = SoroswapPairClient::new(env, &env.register(SoroswapPair, (&a, &b)));
    let (token_in, token_out) = (pair.token_0(), pair.token_1());
    let provider = Address::generate(env);
    StellarAssetClient::new(env, &token_in).mint(&provider, &RESERVE_IN);
    StellarAssetClient::new(env, &token_out).mint(&provider, &RESERVE_OUT);
    pair.deposit(&provider, &RESERVE_IN, &RESERVE_OUT);
    (pair, token_in, token_out)
}

fn swap_in(
    env: &Env,
    pair: &SoroswapPairClient,
    token_in: &Address,
    amount_in: i128,
    out: i128,
) -> bool {
    let trader = Address::generate(env);
    StellarAssetClient::new(env, token_in).mint(&trader, &amount_in);
    TokenClient::new(env, token_in).transfer(&trader, &pair.address, &amount_in);
    pair.try_swap(&0, &out, &trader).is_ok()
}

#[test]
fn fee_is_rounded_up_on_the_input() {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let (pair, token_in, _) = seeded(&env);

    // 1001 in pays a fee of 4, so 997 * r_out / (r_in + 997) = 1067; 997/1000 scaling gives 1068
    assert_eq!(pair.quote(&token_in, &1_001), 1_067);
    assert!(!swap_in(&env, &pair, &token_in, 1_001, 1_068));
}

#[test]
fn swap_accepts_exactly_the_quote() {
    let amount_in = 123_456_789;
    let over = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let (pair, token_in, _) = seeded(&over);
    let out = pair.quote(&token_in, &amount_in);
    assert!(!swap_in(&over, &pair, &token_in, amount_in, out + 1));

    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    let (pair, token_in, token_out) = seeded(&env);
    assert!(swap_in(&env, &pair, &token_in, amount_in, out));
    assert_eq!(
        pair.get_reserves(),
        (RESERVE_IN + amount_in, RESERVE_OUT - out)
    );
    assert_eq!(
        TokenClient::new(&env, &token_out).balance(&pair.address),
        RESERVE_OUT - out
    );
}
