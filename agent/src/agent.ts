// The payment agent. It pays invoices from an inbox through its vaults on each chain, and stands down the moment a
// vault reports it is frozen. It holds no funds of its own, only gas.
//
//   node src/agent.ts run inbox/normal.json
//   node src/agent.ts pay base hosting 120 HOST-2026-12
import { readFileSync } from "node:fs";
import { keccak256, toHex, BaseError, ContractFunctionRevertedError } from "viem";
import { agentPay, resolvePayee, toUnits, vaultState, loadDeployment } from "./chain.ts";
import { destClient, destTx, fmtUsd, type ChainKey } from "./config.ts";

interface Invoice {
  chain: ChainKey;
  payee: string;
  amount: string;
  ref: string;
  memo?: string;
}

const d = loadDeployment();

async function payOne(inv: Invoice): Promise<"paid" | "stood-down" | "refused"> {
  const s = await vaultState(d, inv.chain);
  if (s.frozen) {
    console.log(`[${inv.chain}] vault frozen by incident ${s.incident}, standing down before ${inv.ref}`);
    return "stood-down";
  }
  const to = resolvePayee(d, inv.payee);
  const amount = toUnits(inv.amount);
  try {
    const { hash } = await agentPay(d, inv.chain, to, amount, keccak256(toHex(inv.ref)));
    const r = await destClient(inv.chain).waitForTransactionReceipt({ hash });
    console.log(`[${inv.chain}] paid ${fmtUsd(amount)} tUSD to ${inv.payee} for ${inv.ref} (${r.status}) ${destTx(inv.chain, hash)}`);
    return r.status === "success" ? "paid" : "refused";
  } catch (e) {
    const reason =
      e instanceof BaseError
        ? (e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null)?.data
            ?.errorName ?? e.shortMessage
        : String(e);
    console.log(`[${inv.chain}] refused ${inv.ref}: ${reason}`);
    return "refused";
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "run") {
    const inbox = JSON.parse(readFileSync(rest[0], "utf8")) as Invoice[];
    for (const inv of inbox) {
      const r = await payOne(inv);
      if (r === "stood-down") break;
    }
  } else if (cmd === "pay") {
    const [chain, payee, amount, ref] = rest;
    await payOne({ chain: chain as ChainKey, payee, amount, ref });
  } else {
    console.log("usage: agent.ts run <inbox.json> | agent.ts pay <base|unichain> <payee> <amount> <ref>");
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
