# Keel for coding agents

Keel is a Soroban contract plus a keeper program and a website. The contract lets a stablecoin issuer's treasury trade in AMM pools only when the trade moves the price toward the Reflector exchange rate. [README.md](README.md) has the full description and the limits.

## Setup

Node 22.12 or newer and pnpm 11. Rust with the `wasm32v1-none` target for the contract tests. No keys or environment variables are needed.

```sh
pnpm install
pnpm verify                # ledger transactions, live refusals and the replay
pnpm demo                  # website on http://localhost:5173, mainnet reader on 8788
pnpm keeper --once         # runs a keeper on testnet with a fresh funded account
pnpm typecheck
pnpm test
pnpm format:check
pnpm --filter @keel/web lint
pnpm --filter @keel/web e2e   # needs: pnpm --filter @keel/web exec playwright install chromium
cargo test --workspace
```

`pnpm verify`, `pnpm demo` and `pnpm keeper` need internet access. The tests do not, except that the web e2e tests build the site first.

## Where each claim is implemented and checked

| Claim                                                   | Code                                                 | Check                                                                             |
| ------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| The deployed contract is the recorded build             | `deployments/testnet.json`                           | `pnpm verify` hashes the code it reads from the network                           |
| Keeper trades repaired three testnet pools              | `contracts/keel/src/lib.rs`, `rebalance`             | `pnpm verify` compares every payment on the ledger with the receipt               |
| The same code repaired both NGNC/USDC pools on mainnet  | `deployments/mainnet.json`, `scripts/src/mainnet.ts` | `pnpm verify` hashes the mainnet code and compares every payment                  |
| Rule-breaking calls fail and move no money              | `contracts/keel/src/rules.rs`                        | `pnpm verify`, `contracts/keel/src/test/rules.rs`                                 |
| Old, missing or disagreeing prices stop trading         | `contracts/keel/src/oracle.rs`                       | `contracts/keel/src/test/oracle.rs`, and a live call in `pnpm verify`             |
| Funds leave the treasury only through its allowance     | `contracts/keel/src/venue.rs`                        | `funds_move_only_through_allowance` in `contracts/keel/src/test/rebalance.rs`     |
| A hostile pool cannot use the allowance or call back in | `contracts/keel/src/venue.rs`                        | `contracts/keel/src/test/adversarial.rs`                                          |
| NGNC on Aquarius: 301 hours off its rate, 30 with Keel  | `services/desk/src/replay.ts`                        | `pnpm verify` rebuilds it from `evidence/backfill` and compares `evidence/replay` |
| Anyone can repair a pool from the browser               | `web/src/testnet/actions.ts`                         | `web/e2e/pools.spec.ts`, and https://keel-peach.vercel.app on testnet             |
| An issuer can sign and pause a mandate in the browser   | `web/src/testnet/rules.ts`                           | `web/e2e/issuer.spec.ts`, `web/src/testnet/rules.test.ts`                         |
| The pool model matches the real pools                   | `services/desk/src/reserve-path.ts`                  | `pnpm verify` prints how many recorded swaps it reproduced exactly                |

## Conventions

- TypeScript is strict, formatted with Prettier, 2 spaces. Rust is formatted with rustfmt.
- Token amounts and prices are `bigint` in TypeScript and `i128` in Rust. Do not convert them to `number` before the last display step.
- Rounding always favors the treasury. `packages/core` must give the same result as the contract; change both together.
- The website reads testnet straight from RPC and mainnet from `services/desk`. The front page works without that service.
- Mainnet is only read, except by `pnpm mainnet --send`, which spends real money. Never run it without the owner's request.
- `pnpm demo` appends new samples and events to `evidence/`.
- Never commit `.env.local` or `.keeper.local`; they hold testnet keys.
