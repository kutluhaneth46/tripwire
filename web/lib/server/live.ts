import "server-only";
import { createPublicClient, decodeEventLog, http, type Hex, type Log } from "viem";
import { tripwireAbi, tripwireVaultAbi } from "../abi";
import { CHAINS, CHAIN_KEYS, DEPLOYMENT, LASNA_RPC, chainKeyById, lasna, type ChainKey } from "../config";
import { uintToHex } from "../format";
import type { FeedEvent, Incident, LiveState, VaultView } from "../types";

const lasnaClient = createPublicClient({
  chain: lasna,
  transport: http(LASNA_RPC, { batch: { batchSize: 50, wait: 10 }, retryCount: 2, timeout: 12_000 }),
});
const destClients = Object.fromEntries(
  CHAIN_KEYS.map((k) => [
    k,
    createPublicClient({ chain: CHAINS[k].chain, transport: http(CHAINS[k].rpc, { batch: { batchSize: 30, wait: 10 }, retryCount: 2, timeout: 12_000 }) }),
  ]),
) as Record<ChainKey, ReturnType<typeof createPublicClient>>;

// Kept per server instance. The first request scans from the deploy block, later ones only read new blocks.
const cache = {
  next: BigInt(DEPLOYMENT.tripwire.block),
  events: [] as FeedEvent[],
  blockTs: new Map<bigint, number>(),
  txTs: new Map<string, number | null>(),
};
let inflight: Promise<void> | null = null;

const CHUNK = 30_000n; // Lasna public RPC getLogs limit

function plain(args: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(args)) {
    out[k] = typeof v === "bigint" ? v.toString() : (v as string | number | boolean);
  }
  return out;
}

async function blockTimes(blocks: bigint[]) {
  const missing = [...new Set(blocks)].filter((b) => !cache.blockTs.has(b));
  await Promise.all(
    missing.map(async (b) => {
      const blk = await lasnaClient.getBlock({ blockNumber: b });
      cache.blockTs.set(b, Number(blk.timestamp));
    }),
  );
}

async function scan() {
  const head = await lasnaClient.getBlockNumber();
  while (cache.next <= head) {
    const to = cache.next + CHUNK - 1n > head ? head : cache.next + CHUNK - 1n;
    const logs: Log[] = await lasnaClient.getLogs({ address: DEPLOYMENT.tripwire.address, fromBlock: cache.next, toBlock: to });
    await blockTimes(logs.map((l) => l.blockNumber!));
    for (const l of logs) {
      try {
        const d = decodeEventLog({ abi: tripwireAbi, data: l.data, topics: l.topics });
        cache.events.push({
          id: `${l.transactionHash}-${l.logIndex}`,
          name: d.eventName,
          block: Number(l.blockNumber),
          ts: cache.blockTs.get(l.blockNumber!) ?? 0,
          tx: l.transactionHash!,
          args: plain((d.args ?? {}) as Record<string, unknown>),
        });
      } catch {
        // unknown log
      }
    }
    cache.next = to + 1n;
  }
}

async function txTime(k: ChainKey, hash: string): Promise<number | null> {
  const key = `${k}:${hash}`;
  if (cache.txTs.has(key)) return cache.txTs.get(key)!;
  try {
    const r = await destClients[k].getTransactionReceipt({ hash: hash as Hex });
    const b = await destClients[k].getBlock({ blockNumber: r.blockNumber });
    cache.txTs.set(key, Number(b.timestamp));
    return Number(b.timestamp);
  } catch {
    return null;
  }
}

async function buildIncidents(events: FeedEvent[]): Promise<Incident[]> {
  const map = new Map<number, Incident>();
  for (const e of events) {
    const inc = Number(e.args.incident ?? 0);
    if (e.name === "TripwireFired") {
      const originChainId = Number(e.args.chainId);
      map.set(inc, {
        incident: inc,
        reason: Number(e.args.reason),
        originChain: chainKeyById(originChainId),
        originChainId,
        originTx: uintToHex(String(e.args.originTx)),
        originTs: null,
        detail: String(e.args.detail),
        fireTx: e.tx,
        fireTs: e.ts,
        freezes: {},
        released: {},
      });
      continue;
    }
    const it = map.get(inc);
    if (!it) continue;
    const k = e.args.chainId !== undefined ? chainKeyById(Number(e.args.chainId)) : null;
    if (e.name === "FreezeSent" && k) it.freezes[k] = { ...(it.freezes[k] ?? {}), sentTx: e.tx };
    if (e.name === "FreezeConfirmed" && k) {
      it.freezes[k] = { ...(it.freezes[k] ?? { sentTx: "" }), confirmTx: uintToHex(String(e.args.confirmTx)), elapsed: Number(e.args.elapsed) };
    }
    if (e.name === "RearmStarted") it.rearm = { tx: e.tx, ts: e.ts, chain: chainKeyById(Number(e.args.chainId)), originTx: uintToHex(String(e.args.originTx)) };
    if (e.name === "ReleaseConfirmed" && k) it.released[k] = { tx: uintToHex(String(e.args.confirmTx)), ts: e.ts };
  }
  const list = [...map.values()].sort((a, b) => b.incident - a.incident).slice(0, 25);
  await Promise.all(
    list.map(async (it) => {
      if (it.originChain && BigInt(it.originTx) !== 0n) it.originTs = await txTime(it.originChain, it.originTx);
      for (const k of CHAIN_KEYS) {
        const f = it.freezes[k];
        if (f?.confirmTx) f.confirmTs = await txTime(k, f.confirmTx);
      }
    }),
  );
  return list;
}

async function vaultView(k: ChainKey): Promise<VaultView> {
  const c = destClients[k];
  const address = DEPLOYMENT.vaults[k].vault;
  const read = (functionName: "frozen" | "incident" | "balance" | "seq" | "totalPaid" | "cap") =>
    c.readContract({ address, abi: tripwireVaultAbi, functionName });
  const [frozen, incident, balance, seq, totalPaid, cap, gas] = await Promise.all([
    read("frozen"), read("incident"), read("balance"), read("seq"), read("totalPaid"), read("cap"),
    c.getBalance({ address }),
  ]);
  return {
    address,
    token: DEPLOYMENT.vaults[k].token,
    frozen: frozen as boolean,
    incident: Number(incident),
    balance: String(balance),
    seq: Number(seq),
    totalPaid: String(totalPaid),
    cap: String(cap),
    gas: String(gas),
  };
}

export async function getLive(): Promise<LiveState> {
  if (!inflight) inflight = scan().finally(() => (inflight = null));
  await inflight;
  const a = DEPLOYMENT.tripwire.address;
  const r = <T,>(functionName: string) =>
    lasnaClient.readContract({ address: a, abi: tripwireAbi, functionName: functionName as never }) as Promise<T>;
  const [tripped, incident, tripReason, trippedAt, windowSpent, burstCount, paymentsSeen, volumeSeen, rules, balance, head, base, unichain] =
    await Promise.all([
      r<boolean>("tripped"), r<bigint>("incident"), r<number>("tripReason"), r<bigint>("trippedAt"),
      r<bigint>("windowSpent"), r<bigint>("burstCount"), r<bigint>("paymentsSeen"), r<bigint>("volumeSeen"),
      r<readonly [bigint, number, number, number, boolean, boolean]>("rules"),
      lasnaClient.getBalance({ address: a }),
      lasnaClient.getBlockNumber(),
      vaultView("base"),
      vaultView("unichain"),
    ]);
  const allow = new Map<string, boolean>();
  for (const e of cache.events) if (e.name === "PayeeAllowed") allow.set(String(e.args.payee), Boolean(e.args.allowed));
  return {
    now: Date.now(),
    head: Number(head),
    tripwire: {
      address: a,
      tripped,
      incident: Number(incident),
      tripReason: Number(tripReason),
      trippedAt: Number(trippedAt),
      windowSpent: String(windowSpent),
      burstCount: Number(burstCount),
      paymentsSeen: Number(paymentsSeen),
      volumeSeen: String(volumeSeen),
      balance: String(balance),
      rules: {
        budget: String(rules[0]), window: Number(rules[1]), burstMax: Number(rules[2]), burstWindow: Number(rules[3]),
        allowlistOn: rules[4], doublePayOn: rules[5],
      },
      allowlist: [...allow.entries()].filter(([, v]) => v).map(([k]) => k),
    },
    vaults: { base, unichain },
    events: cache.events.slice(-160).reverse(),
    incidents: await buildIncidents(cache.events),
  };
}
