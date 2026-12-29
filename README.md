# Keel

Keel keeps a local-currency stablecoin close to its real exchange rate in Stellar's Soroban AMM pools, using the issuer's own treasury and rules that the contract enforces.

**Try it on testnet: https://keel-peach.vercel.app**

The same contract has also repaired both NGNC/USDC pools [on mainnet](#live-on-mainnet).

A coin such as NGNC promises 1 coin = 1 naira. Only its issuer can redeem it at that rate, so when a pool drifts, few outsiders have a reason to close the gap. Between 12 and 25 December 2026 the NGNC/USDC pool on Aquarius was outside a 0.5% band (1% on weekends) for all 301 recorded hours and sat 9.4% from the Reflector naira rate on average. Replayed with Keel, the same trades leave it outside the band for 30 hours.

## Who it is for

- **Small stablecoin issuers** that list on Aquarius or Soroswap and have no market maker. The treasury signs one mandate and keeps custody of its funds.
- **Keepers**: anyone can run the keeper program. Each accepted trade pays them a capped share of what the treasury gained.
- **Wallets and apps** that route through these pools and want them to quote the real rate.

Large issuers with professional market makers do not need this. Circle EURC pools already stay near their rate.

## How it works

1. The treasury approves limited token allowances and signs a mandate: fair price feeds, allowed pools, band, cap per trade, cap per day and the keeper's share.
2. When a pool leaves the band, any keeper calls `rebalance` with a trade size.
3. The contract reads Reflector and the pool, and accepts the trade only if it passes every rule. The treasury receives the output minus the keeper's bounty.

| Attempt                                                   | Contract error                         |
| --------------------------------------------------------- | -------------------------------------- |
| Trade while the price is fine                             | `InsideBand`                           |
| Trade away from the fair price                            | `WrongSide`                            |
| Push the pool past the fair price                         | `Overshoot`                            |
| Pay a worse average price than the band allows            | `ExecutionOutsideBand`                 |
| Use an old price                                          | `StaleOracle`                          |
| Trade while USDC is off its dollar, or two feeds disagree | `QuoteDepeg`, `SourceGap`              |
| Go over a limit                                           | `TradeCapExceeded`, `DailyCapExceeded` |

The treasury can pause a mandate or revoke its allowances at any time.

## Use it

The website works with a Stellar wallet set to testnet, or with a test account that it creates in your browser. You can do both jobs yourself:

- **Pools**: open a pool, trade to push its price away from the real rate, then repair it as a keeper and collect the reward.
- **For issuers**: sign a mandate for your own treasury, choose its limits, pause it and resume it.
- **Replay**: see each recorded mainnet pool with and without Keel. **Pools > Mainnet** shows the prices right now.

Wallets connect through Stellar Wallets Kit, including Varial (formerly Freighter). A test account's key stays in your browser and holds only testnet money.

## How to run

You need Node 22.12 or newer and pnpm 11. No keys or environment variables are needed.

```sh
pnpm install
pnpm demo
```

Open http://localhost:5173. This starts the website and a read-only service that reads the mainnet pools every minute. It is the same site as the one above.

Check the claims in this file:

```sh
pnpm verify
```

It hashes the deployed contract code, reads the repairs and refusals below from the testnet and mainnet ledgers and compares every payment, asks the contract to accept two bad trades right now, and rebuilds the mainnet replay from the recorded events.

Run a keeper yourself:

```sh
pnpm keeper --once
```

It creates a testnet account funded by friendbot, checks every pool and corrects those outside their band. It prints each transaction. If every pool is on its rate, it has nothing to do. Without `--once` it keeps watching.

Tests:

```sh
pnpm test
cargo test --workspace
```

The contract tests need Rust with the `wasm32v1-none` target. To deploy your own copy to testnet, use stellar-cli 30.0.1 and run `pnpm setup:testnet`, then `pnpm deploy:keel`. The scripts create their testnet keys in `.env.local`.

## Live on testnet

Contract: [`CCWGRVOAEYGWA6HBGSLHVNZY4WIYZ2GIBHFJG7Q4UHOPLT2OLTFIXU5A`](https://testnet.soroscan.io/contract/CCWGRVOAEYGWA6HBGSLHVNZY4WIYZ2GIBHFJG7Q4UHOPLT2OLTFIXU5A)

| What happened                                            | Transaction                                                                                                 |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| tBRL pool on Aquarius moved from -1.95% to -0.63%        | [90ad151e](https://testnet.soroscan.io/tx/90ad151ea4ec4a13f6882ea44e67816a752be4c87270af142f4718ae33db5761) |
| tBRL pool on Soroswap moved from -1.95% to -0.63%        | [1c135af8](https://testnet.soroscan.io/tx/1c135af88ec82bbb4929b080139000fd2d5e3475f0991a25c6350dd5965bb9b1) |
| Circle EURC pool on Aquarius moved from -2.10% to -0.09% | [cc9b39f7](https://testnet.soroscan.io/tx/cc9b39f7f6fcffe3db25709c24cb7bc44d27bf7a576c9b3534cab620c418e131) |
| Refused: wrong direction                                 | [639d20bf](https://testnet.soroscan.io/tx/639d20bf7c24f7943f2bbb8ea602b6a1aa041feb5c53eb14b730131100118e7f) |
| Refused: past the fair price                             | [57a50e8a](https://testnet.soroscan.io/tx/57a50e8a49f1110c99b6e3a8cb790900584ee16a173565cc93445064132d8857) |
| Refused: price worse than the band                       | [1387389a](https://testnet.soroscan.io/tx/1387389a3aab6906489e8328df03ca04d7905a34805db95622ec0d62b2de2026) |
| Refused: old oracle price                                | [52aacf12](https://testnet.soroscan.io/tx/52aacf12ee14dd5f6e953c8cd82a5ad1f8e9b0a818471abdb39198d03e9fba33) |

Every other address and setup transaction is in [deployments/testnet.json](deployments/testnet.json).

## Live on mainnet

Contract, with the same code: [`CC4PZ3ESKLFWWVNMMIVA6XBYP6MWHNFDHXWGAN2MVRVYJMN4NJPKPQFS`](https://soroscan.io/contract/CC4PZ3ESKLFWWVNMMIVA6XBYP6MWHNFDHXWGAN2MVRVYJMN4NJPKPQFS)

On 29 December 2026 it repaired both NGNC/USDC pools under a mandate of at most 1 USDC per trade and 2 USDC per day.

| Pool     | Before | After  | Paid        | Transaction                                                                                         |
| -------- | ------ | ------ | ----------- | --------------------------------------------------------------------------------------------------- |
| Aquarius | -8.25% | -0.09% | 0.3164 USDC | [55259347](https://soroscan.io/tx/5525934768546652a94dc66b771125980a9ecb071ee9c38cfaed125cfb13ba27) |
| Soroswap | -7.81% | -0.28% | 0.2162 USDC | [617d075d](https://soroscan.io/tx/617d075d42c72c2cf45649a94c75cc974c5f9a6d2063c188e31ae06ad951ff1a) |

- We are not the issuer of NGNC. The treasury is our own account with our own money, and the same account called the contract as the keeper.
- The repairs did not hold. Within ten seconds a trading bot brought cheaper NGNC from other pools and sold it into both, and the prices fell back to about 3% below the naira. Three minutes later the Aquarius pool was 6% below. Holding the price takes keepers all day, a daily budget, and an issuer that redeems the coin at full value.

`pnpm mainnet` is the script that did this. It needs its own funded key in the Stellar CLI and only simulates unless it is run with `--send`.

## The mainnet replay

`evidence/` holds the pool and Reflector events recorded from mainnet and the replay built from them.

| Pool                      | Hours recorded | Outside the band | With Keel | Keel trades | Volume |
| ------------------------- | -------------- | ---------------- | --------- | ----------- | ------ |
| Aquarius NGNC/USDC        | 301            | 301              | 30        | 54          | $3.61  |
| Soroswap NGNC/USDC        | 301            | 296              | 39        | 18          | $1.49  |
| Aquarius GBPC/USDC        | 301            | 301              | 79        | 34          | $3.89  |
| Aquarius Circle USDC/EURC | 301            | 5                | 1         | 13          | $73.41 |

Rebuild it from the recorded events with `pnpm --filter @keel/desk replay --offline`. This rewrites the files in `evidence/replay`, without the check against wider market prices.

What the replay does not show:

- It assumes that a pool held at the fair price attracts no extra selling from other markets. In reality it would, up to the daily cap, as the mainnet repairs above showed.
- Gains are counted at the official rate. They are real only for an issuer that redeems its coin at that rate. NGNC traded 7.6% below it across Stellar's classic markets in the same period.
- The gap also moves without Keel. Other traders brought NGNC back to within 1% on 25 December.

## Limits and what is simulated

- Keel has had no external audit. The app and the keeper program run on testnet. The mainnet contract holds one small mandate of our own.
- tBRL is our own test coin and we act as its issuer. The EURC and USDC on testnet are Circle's test coins.
- The price drops in the recorded repairs were caused by our own trading account. On the website, visitors cause them.
- The EURC demo pool holds only a few coins, so anyone on testnet can move it far from its rate. The tBRL pools are the main demo.
- The mainnet pools with large gaps are small, about $10 to $20 for NGNC. Keel keeps a price honest. It does not create liquidity.
- Keel trades only when the price is further off than the band plus the pool fee, so a pool can rest slightly outside the band.
- On very small pools the bounty is less than the network fee, so the issuer would run its own keeper.
- Only constant-product pools are traded. Stable and concentrated pools are shown but not corrected.

## Prior art

Curve's PegKeeper, Frax AMOs and Mento also defend a peg with on-chain trades. Keel applies the idea to coins of any currency with a Reflector feed, on pools the issuer does not control, through allowances instead of minting rights.

## Layout

```
contracts/keel     the Soroban contract
packages/core      price and sizing math shared by the TypeScript programs
services/keeper    the keeper program
services/desk      mainnet reader, recorder and replay
evidence           recorded mainnet events and the replay
deployments        testnet and mainnet addresses and transactions
scripts            testnet setup, the mainnet run, demo trades, refused attempts and pnpm verify
web                the website, including the keeper and issuer screens
```

[AGENTS.md](AGENTS.md) maps each claim to its code and test.

Built by [Fajrin Firmana](https://github.com/fxjrin) for Stellar Hacks: Full Orbit.
