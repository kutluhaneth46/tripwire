# Tripwire

**One kill switch for my agent wallets on every chain.**

My payment agent spends from vaults on Base and Unichain. Each vault only knows its own chain, so no single chain can tell that the agent already spent its budget elsewhere, paid the same invoice twice, or is suddenly sending money to a stranger. Tripwire is a reactive contract on Reactive Network that watches every vault at once, keeps the rules no single chain can check, and freezes every vault within seconds when one breaks.

* **Live dashboard:** https://tripwire.kutluhaneth.com
* **Demo video:** https://youtu.be/YPknBQr2lD0
* **Track:** Set It and Forget It, Reactive Omni Buildathon
* **Networks:** Reactive Lasna testnet, Base Sepolia, Unichain Sepolia

![Tripwire live view](docs/live.png)

## Why it needs Reactive Network

An agent with vaults on two chains has two half views. Base sees 340 tUSD of spend and thinks the agent is fine. Unichain sees 190 tUSD and thinks the same. Together they broke a 500 tUSD budget. A double paid invoice looks perfectly normal on each chain on its own. A keeper bot could watch both, but then the safety of my money depends on a server I have to run, keep funded and keep online.

With Reactive Network the watcher is itself a contract. It subscribes to the vault events on every chain, holds the cross chain state on Lasna, and sends the freeze as callbacks that land on every chain. There is no server in the loop and nothing for me to babysit: set the rules once and forget it.

## How it works

```
 Base Sepolia                         Reactive Lasna                         Unichain Sepolia
┌──────────────────┐   Payment      ┌───────────────────────┐   Payment     ┌──────────────────┐
│ TripwireVault    │ ─────────────▶ │ Tripwire (reactive)   │ ◀──────────── │ TripwireVault    │
│ local cap        │   Panic        │ rolling budget        │   Panic       │ local cap        │
│ agent pays here  │                │ burst counter         │               │ agent pays here  │
│                  │ ◀───────────── │ invoice ledger        │ ────────────▶ │                  │
└──────────────────┘  trip()        │ shared allowlist      │  trip()       └──────────────────┘
                      callback      └───────────────────────┘  callback
```

1. The agent pays invoices with `pay(to, amount, ref)` on whichever chain the vendor uses. The vault enforces its own local cap and emits `Payment`.
2. `Tripwire.react()` on Lasna sees every `Payment` from every vault and updates state no single chain has: spend over a rolling window across all chains, payments per minute across all chains, which chain already paid each invoice ref, and one shared payee allowlist.
3. When a rule breaks, the reactive contract emits `TripwireFired` and requests a `trip()` callback on **every** vault. Each vault freezes, optionally moves its balance to a safe address, and emits `Frozen`.
4. Tripwire subscribes to `Frozen` as well, so it records a `FreezeConfirmed` acknowledgement per chain. The whole loop, and proof that it closed, is on chain.
5. To recover, I press rearm on any chain. `RearmRequested` reaches Lasna, Tripwire clears its window and sends `release()` to every vault.

### Rules only Reactive can see

| Rule | Trips when | Reason code |
|---|---|---|
| Budget across chains | spend across all chains inside the rolling window passes the budget (500 tUSD per hour in the demo) | `GLOBAL_BUDGET` |
| Burst across chains | more than 4 payments across all chains inside 60 seconds, the shape of a looping agent | `BURST` |
| Same invoice on two chains | an invoice ref already paid on one chain is paid on another | `DOUBLE_PAY` |
| Shared payee allowlist | a payment goes to an address outside the one list that covers every chain | `UNLISTED_PAYEE` |
| Panic from any chain | I press panic on one vault and every other vault freezes too | `PANIC` |

### Safety details

* Vaults accept `trip()` and `release()` only from the Reactive callback proxy with my Tripwire as the RVM id (`onlyServiceProvider` plus `onlyCallbackSender`).
* `release()` ignores stale incidents, so an old release can never reopen a vault frozen by a newer incident.
* A local panic freezes its own vault immediately, before Reactive even sees it.
* `ownerRelease()` is a local escape hatch, so my funds never depend on Reactive Network being up. `withdraw()` is always available to the owner.
* A per payment cap and per chain invoice dedup stay enforced locally, so the vault is safe on its own and Tripwire adds the cross chain layer.
* `nonReentrant` on every token move, tested with a hostile token. Bounded loops: at most 8 vaults, 12 window buckets, an 8 entry ring for the burst counter.
* Callback debt is visible and settleable on both sides (`coverDebt`).

## Measured on testnet

Every scenario below ran live on Lasna, Base Sepolia and Unichain Sepolia. The Incidents page on the dashboard shows every step with its explorer link.

| Incident | From | Every vault frozen, block timestamps | Every vault frozen, wall clock from send |
|---|---|---|---|
| Unlisted payee (leaked agent key) | Base | within 2 s of the origin block | 3.5 s |
| Double pay | Unichain | within 2 s | 4.1 s |
| Budget across chains | Base | within 2 s | 3.2 s |
| Burst | Base | within 2 s | 2.7 s |
| Panic | Unichain | within 2 s | 2.5 s |

Reactive picked up a normal payment about 1 s after it was included. In the leak run the attacker tried Unichain next and the transaction reverted because that vault was already frozen. Rearm reopened both vaults within about 3.5 s.

## Deployed contracts

| Contract | Network | Address |
|---|---|---|
| Tripwire (reactive) | Reactive Lasna, 5318007 | [`0x72b58596438fdf1f990cadead6ae7350e4590392`](https://lasna.reactscan.net/address/0x72b58596438fdf1f990cadead6ae7350e4590392) |
| TripwireVault | Base Sepolia, 84532 | [`0xaf5bf4c3752103a145fde175c7dcecc9bb7e4628`](https://sepolia.basescan.org/address/0xaf5bf4c3752103a145fde175c7dcecc9bb7e4628) |
| TripwireVault | Unichain Sepolia, 1301 | [`0xaf5bf4c3752103a145fde175c7dcecc9bb7e4628`](https://sepolia.uniscan.xyz/address/0xaf5bf4c3752103a145fde175c7dcecc9bb7e4628) |
| MockUSD (tUSD) | Base Sepolia | [`0x09eab70e29ee8671603ab16ddce22f1936177a67`](https://sepolia.basescan.org/address/0x09eab70e29ee8671603ab16ddce22f1936177a67) |
| MockUSD (tUSD) | Unichain Sepolia | [`0x09eab70e29ee8671603ab16ddce22f1936177a67`](https://sepolia.uniscan.xyz/address/0x09eab70e29ee8671603ab16ddce22f1936177a67) |

The full record, including deploy transactions and roles, is in [`deployments/testnet.json`](deployments/testnet.json). Every measured run is in [`agent/runs`](agent/runs).

### Transaction trail of one incident (leaked agent key)

1. Leaked key pays the attacker 200 tUSD on Base: [origin](https://sepolia.basescan.org/tx/0x4f917649c3af1b32c72a5a037bf63cbee1abd2f80ac5af97bffb27d49187b762)
2. Tripwire fires incident 1, `UNLISTED_PAYEE`: [reactive tx](https://lasna.reactscan.net/tx/0x5b2c69bd927122365b62b719d8ee2d614d9e3775a8d4beac80b4757e91f3b251)
3. Freeze callback on Base: [callback](https://sepolia.basescan.org/tx/0x0072bf0b284909135dd680cbcd8d1731cbc4430c01c0780ce83823837e74c2f6)
4. Freeze callback on Unichain: [callback](https://sepolia.uniscan.xyz/tx/0xf6ac9d0ce5ead246a37161dbc3698d9b5f91d3b43741422e49d49f4841312942)
5. Attacker tries Unichain next and is refused: [reverted](https://sepolia.uniscan.xyz/tx/0x4894017076e632037f4f4c3cff8d3762d1e0850a82340a7d5ad8187b283a66de)
6. I rearm from Unichain and both vaults reopen: [rearm](https://sepolia.uniscan.xyz/tx/0x0f85d1a500752522d13768d54ff517015013c5adc0c39b51fb7d91ae5ab95cc8)

## Dashboard

* **Live:** the wire between both vaults and the reactive contract, vault balances, rule meters for the cross chain budget and burst counter, and a live feed of every reactive event.
* **Incidents and latency:** every incident as a four step timeline (origin, reactive fire, freeze on each chain) with block timestamps and links, plus wall clock measurements of every run.
* **Owner console:** panic, rearm and local release from an injected wallet.
* **How it works:** rules, safety notes and contract addresses.

The dashboard reads chain state through a small server route (`/api/live`) that scans Tripwire events on Lasna and reads both vaults. No database, no accounts, no analytics.

## Repository

```
contracts/   Solidity 0.8.29, Foundry, reactive-lib-omni
  src/Tripwire.sol        reactive contract on Lasna
  src/TripwireVault.sol   callback contract on each destination chain
  src/MockUSD.sol         six decimal test dollar, anyone can mint a little
  test/                   unit, fuzz, invariant and end to end story tests
agent/       TypeScript and viem
  src/deploy.ts           deploys and wires the whole fleet, resumable
  src/agent.ts            payment agent that stands down when its vault is frozen
  src/owner.ts            status, panic, rearm, release, allowlist, top up
  src/scenario.ts         live scenarios with latency measurement
  scripts/local-net.ts    local simulator: three anvil nodes plus a relay
web/         Next.js 16 dashboard on Vercel
deployments/ testnet deployment record
```

## Run it

Requirements: Foundry, Node 22.18 or newer.

```bash
git clone --recursive https://github.com/kutluhaneth46/tripwire
cd tripwire/contracts && forge test
```

Keys: the scripts read one private key per role (`deployer`, `agent`, `hosting`, `api`, `safe`, `attacker`) from `TRIPWIRE_<ROLE>_KEY` or from `<role>.key` files in the directory named by `TRIPWIRE_SECRETS`, which defaults to `../reactive-secrets` next to the repo. Keys never live in the repo.

Local end to end without testnet funds (three anvil nodes and a relay that plays Reactive Network):

```bash
anvil --port 8645 --chain-id 5318007 &
anvil --port 8646 --chain-id 84532 &
anvil --port 8647 --chain-id 1301 &
export LASNA_RPC=http://127.0.0.1:8645 BASE_SEPOLIA_RPC=http://127.0.0.1:8646 \
       UNICHAIN_SEPOLIA_RPC=http://127.0.0.1:8647 TRIPWIRE_DEPLOYMENT=$PWD/local.json
cd contracts && forge build && cd ../agent && npm install && npm run abi
node scripts/local-net.ts                 # mock system contract and callback proxies, funds the roles
node src/deploy.ts                        # same deploy script as testnet
node scripts/local-net.ts --relay &       # relays logs to react() and callbacks back to the vaults
node src/scenario.ts all
```

Testnet:

```bash
cd agent && node src/deploy.ts --react-eth 0.2 --tripwire-fund 5 --vault-fund 0.005
node src/owner.ts status
node src/scenario.ts leak
cd ../web && node scripts/sync.mjs && npm install && npm run dev
```

`deploy.ts` buys lREACT through the Lasna faucet contract on Base Sepolia, deploys Tripwire with its rules, deploys a token and vault on each chain, registers the vaults (which creates the subscriptions), sets the allowlist and funds callback gas. It saves progress and can resume.

## Tests

57 Foundry tests, 100% line, statement, branch and function coverage of `src/`:

* **Unit:** every rule, every revert path, callback authentication, stale releases, local panic, escape hatch, ownership, debt.
* **Fuzz:** budget, burst, unlisted payee and double pay boundaries, vault caps.
* **Invariant:** random payments, panics, rearms and time jumps across both chains. Every vault agrees with the Tripwire state, accounting balances, and an attacker never gets more than one payment through before everything freezes.
* **Reentrancy:** a hostile token that calls back into the vault.
* **Story:** a normal day, a leaked agent key, containment, evacuation to the safe, and rearm.

The test harness simulates the Reactive system contract and callback proxies and relays logs between chains, so the same `react()` code paths run in tests as on Lasna.

## What's next

* Per agent rule sets, so one Tripwire guards many agents with different budgets.
* More origin chains, and vaults that wrap existing smart accounts as a module.
* Price aware budgets in USD for vaults holding different tokens.
* Notification hooks on `TripwireFired` for the owner's phone.
* Mainnet on Reactive with real stablecoin vaults.

## License

MIT. Built by [KutluhanEth](https://kutluhaneth.com).
