// Owner tools: status of the whole fleet, panic, rearm, local release, allowlist and rules.
//
//   node src/owner.ts status
//   node src/owner.ts panic unichain
//   node src/owner.ts rearm base
//   node src/owner.ts release base          (local escape hatch, no Reactive needed)
//   node src/owner.ts allow 0xabc... [false]
//   node src/owner.ts topup base 2000
import { formatEther, type Address } from "viem";
import { tripwireAbi } from "./abi.ts";
import { CHAINS, ownerCall, tripwireState, vaultState, topUp, toUnits, loadDeployment } from "./chain.ts";
import { destClient, destTx, lasnaClient, lasnaWallet, LASNA_TIP, lasnaTx, fmtUsd, REASONS, type ChainKey } from "./config.ts";

const d = loadDeployment();

async function status() {
  const t = await tripwireState(d);
  const lc = lasnaClient();
  const react = await lc.getBalance({ address: d.tripwire.address });
  console.log(`Tripwire ${d.tripwire.address} on Lasna, balance ${formatEther(react)} lREACT`);
  console.log(`  ${t.tripped ? `TRIPPED incident ${t.incident} reason ${REASONS[t.tripReason]}` : "armed"}; payments seen ${t.paymentsSeen}`);
  console.log(`  window spend ${fmtUsd(t.windowSpent)} / ${fmtUsd(t.rules[0])} tUSD, burst ${t.burstCount} / ${t.rules[2]} per ${t.rules[3]}s`);
  for (const k of CHAINS) {
    const s = await vaultState(d, k);
    const gas = await destClient(k).getBalance({ address: d.vaults[k].vault });
    console.log(
      `  [${k}] ${d.vaults[k].vault} ${s.frozen ? `FROZEN (incident ${s.incident})` : "open"}, balance ${fmtUsd(s.balance)} tUSD, paid ${s.seq} times, callback gas ${formatEther(gas)} ETH`,
    );
  }
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  switch (cmd) {
    case "status":
      return status();
    case "panic":
    case "rearm":
    case "release": {
      const key = a as ChainKey;
      const fn = cmd === "panic" ? "panic" : cmd === "rearm" ? "requestRearm" : "ownerRelease";
      const { hash } = await ownerCall(d, key, fn);
      await destClient(key).waitForTransactionReceipt({ hash });
      console.log(`${cmd} on ${key}: ${destTx(key, hash)}`);
      return;
    }
    case "allow": {
      const lw = lasnaWallet("deployer");
      const hash = await lw.writeContract({
        maxPriorityFeePerGas: LASNA_TIP,
        address: d.tripwire.address,
        abi: tripwireAbi,
        functionName: "setAllowed",
        args: [[a as Address], b !== "false"],
      });
      await lasnaClient().waitForTransactionReceipt({ hash });
      console.log(`allowlist ${a} ${b !== "false"}: ${lasnaTx(hash)}`);
      return;
    }
    case "topup": {
      const amt = toUnits(b ?? "2000");
      const h = await topUp(d, a as ChainKey, amt, amt);
      console.log(h ? `minted on ${a}: ${destTx(a as ChainKey, h)}` : "already funded");
      return;
    }
    default:
      console.log("usage: owner.ts status | panic <chain> | rearm <chain> | release <chain> | allow <addr> [false] | topup <chain> [amount]");
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
