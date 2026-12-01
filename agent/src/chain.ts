// Thin helpers over viem used by the agent, the owner tools and the scenarios.
import { decodeEventLog, type Address, type Hex, type Log } from "viem";
import { tripwireAbi, tripwireVaultAbi, mockUSDAbi } from "./abi.ts";
import { destClient, destWallet, lasnaClient, loadDeployment, addressOf, type ChainKey, type Deployment } from "./config.ts";

export const CHAINS: ChainKey[] = ["base", "unichain"];

export function resolvePayee(d: Deployment, p: string): Address {
  if (p.startsWith("0x")) return p as Address;
  if (p === "hosting" || p === "api" || p === "safe" || p === "attacker") return d.roles[p];
  return addressOf(p);
}

export const toUnits = (amount: string): bigint => {
  const [i, f = ""] = amount.split(".");
  return BigInt(i) * 1_000_000n + BigInt((f + "000000").slice(0, 6));
};

export async function vaultState(d: Deployment, key: ChainKey) {
  const c = destClient(key);
  const v = d.vaults[key].vault;
  const [frozen, incident, seq, totalPaid, balance, cap, agent] = await Promise.all([
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "frozen" }),
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "incident" }),
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "seq" }),
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "totalPaid" }),
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "balance" }),
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "cap" }),
    c.readContract({ address: v, abi: tripwireVaultAbi, functionName: "agent" }),
  ]);
  return { frozen, incident, seq, totalPaid, balance, cap, agent };
}

export async function tripwireState(d: Deployment) {
  const c = lasnaClient();
  const a = d.tripwire.address;
  const [tripped, incident, tripReason, trippedAt, windowSpent, burstCount, paymentsSeen, rules, vaults] =
    await Promise.all([
      c.readContract({ address: a, abi: tripwireAbi, functionName: "tripped" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "incident" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "tripReason" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "trippedAt" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "windowSpent" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "burstCount" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "paymentsSeen" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "rules" }),
      c.readContract({ address: a, abi: tripwireAbi, functionName: "vaults" }),
    ]);
  return { tripped, incident, tripReason, trippedAt, windowSpent, burstCount, paymentsSeen, rules, vaults };
}

/** Sends a payment from the agent key. `force` skips gas estimation so a refused payment still lands on chain. */
export async function agentPay(
  d: Deployment,
  key: ChainKey,
  to: Address,
  amount: bigint,
  ref: Hex,
  opts: { role?: string; force?: boolean } = {},
): Promise<{ hash: Hex; sentAt: number }> {
  const w = destWallet(key, opts.role ?? "agent");
  const sentAt = Date.now();
  const hash = await w.writeContract({
    address: d.vaults[key].vault,
    abi: tripwireVaultAbi,
    functionName: "pay",
    args: [to, amount, ref],
    ...(opts.force ? { gas: 150_000n } : {}),
  });
  return { hash, sentAt };
}

export async function ownerCall(
  d: Deployment,
  key: ChainKey,
  fn: "panic" | "requestRearm" | "ownerRelease",
): Promise<{ hash: Hex; sentAt: number }> {
  const w = destWallet(key, "deployer");
  const sentAt = Date.now();
  const hash = await w.writeContract({ address: d.vaults[key].vault, abi: tripwireVaultAbi, functionName: fn });
  return { hash, sentAt };
}

export async function topUp(d: Deployment, key: ChainKey, min: bigint, to: bigint): Promise<Hex | null> {
  const c = destClient(key);
  const bal = await c.readContract({ address: d.vaults[key].vault, abi: tripwireVaultAbi, functionName: "balance" });
  if (bal >= min) return null;
  const w = destWallet(key, "deployer");
  const hash = await w.writeContract({
    address: d.vaults[key].token,
    abi: mockUSDAbi,
    functionName: "mint",
    args: [d.vaults[key].vault, to - bal],
  });
  await c.waitForTransactionReceipt({ hash });
  return hash;
}

export type TripwireLog = ReturnType<typeof decodeTripwire>;

export function decodeTripwire(l: Log) {
  return decodeEventLog({ abi: tripwireAbi, data: l.data, topics: l.topics });
}

/** Reads Tripwire events on Lasna in 30k block chunks (the public RPC limit). */
export async function tripwireLogs(d: Deployment, fromBlock: bigint, toBlock?: bigint) {
  const c = lasnaClient();
  const end = toBlock ?? (await c.getBlockNumber());
  const out: (Log & { decoded: TripwireLog })[] = [];
  for (let from = fromBlock; from <= end; from += 30_000n) {
    const to = from + 29_999n > end ? end : from + 29_999n;
    const logs = await c.getLogs({ address: d.tripwire.address, fromBlock: from, toBlock: to });
    for (const l of logs) {
      try {
        out.push({ ...l, decoded: decodeTripwire(l) });
      } catch {
        // not one of ours
      }
    }
  }
  return out;
}

export const hexToUint = (h: Hex | bigint): bigint => (typeof h === "bigint" ? h : BigInt(h));
export const uintToHex = (v: bigint): Hex => `0x${v.toString(16).padStart(64, "0")}` as Hex;

export { loadDeployment };
