# Tripwire contracts

* `src/Tripwire.sol`: the reactive contract on Reactive Lasna. Subscribes to every vault, keeps the cross chain rules, sends freeze and release callbacks.
* `src/TripwireVault.sol`: the callback contract on each destination chain. Holds the agent's funds, enforces a local cap, freezes on command.
* `src/MockUSD.sol`: six decimal test dollar for the demo.

```bash
forge test
forge coverage --report summary --no-match-coverage "test|script"
```

See the main [README](../README.md) for the design and deployed addresses.
