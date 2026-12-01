// Measures the full loop of an incident: origin transaction on one chain, the reactive transaction on Lasna that
// fires the tripwire, and the freeze callbacks landing on every chain. Two clocks are recorded:
//   wall: milliseconds on this machine, when each step was first observed by polling (150 to 250 ms resolution)
//   chain: block timestamps of each transaction (1 second resolution on every chain involved)
import type { Hex } from "viem";
import { tripwireVaultAbi } from "./abi.ts";
import { CHAINS, decodeTripwire, uintToHex } from "./chain.ts";
import { destClient, lasnaClient, type ChainKey, type Deployment } from "./config.ts";
import { tripwireAbi } from "./abi.ts";

export interface LoopMeasure {
  originChain: ChainKey;
  originTx: Hex;
  sentAt: number;
  includedAt: number;
  originBlockTs: number;
  incident: number;
  reason: number;
  reactiveTx: Hex;
  firedSeenAt: number;
  firedBlockTs: number;
  freezes: Record<ChainKey, { seenAt: number; callbackTx: Hex | null; blockTs: number | null }>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitIncluded(chain: ChainKey, hash: Hex) {
  const r = await destClient(chain).waitForTransactionReceipt({ hash, pollingInterval: 100 });
  const at = Date.now();
  const block = await destClient(chain).getBlock({ blockNumber: r.blockNumber });
  return { receipt: r, at, blockTs: Number(block.timestamp) };
}

/** Polls Lasna for a Tripwire event matching `match`, starting at `fromBlock`. */
export async function waitLasnaEvent(
  d: Deployment,
  fromBlock: bigint,
  match: (e: ReturnType<typeof decodeTripwire>) => boolean,
  timeoutMs = 120_000,
) {
  const c = lasnaClient();
  const start = Date.now();
  let from = fromBlock;
  while (Date.now() - start < timeoutMs) {
    const head = await c.getBlockNumber();
    if (head >= from) {
      const logs = await c.getLogs({ address: d.tripwire.address, fromBlock: from, toBlock: head });
      for (const l of logs) {
        const e = decodeTripwire(l);
        if (match(e)) {
          const seenAt = Date.now();
          const block = await c.getBlock({ blockNumber: l.blockNumber! });
          return { event: e, log: l, seenAt, blockTs: Number(block.timestamp) };
        }
      }
      from = head + 1n;
    }
    await sleep(200);
  }
  throw new Error("timed out waiting for Lasna event");
}

export async function waitVaultFrozen(d: Deployment, chain: ChainKey, want: boolean, timeoutMs = 120_000) {
  const c = destClient(chain);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const f = await c.readContract({ address: d.vaults[chain].vault, abi: tripwireVaultAbi, functionName: "frozen" });
    if (f === want) return Date.now();
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${chain} vault frozen=${want}`);
}

export async function measureIncident(d: Deployment, originChain: ChainKey, originTx: Hex, sentAt: number, lasnaFrom: bigint) {
  const inc = await waitIncluded(originChain, originTx);
  const fired = waitLasnaEvent(d, lasnaFrom, (e) => e.eventName === "TripwireFired" && uintToHex(e.args.originTx) === originTx);
  const freezeWall = Object.fromEntries(
    await Promise.all(CHAINS.map(async (k) => [k, await waitVaultFrozen(d, k, true)] as const)),
  ) as Record<ChainKey, number>;
  const f = await fired;
  if (f.event.eventName !== "TripwireFired") throw new Error("unexpected event");
  const incident = f.event.args.incident;
  const freezes = {} as LoopMeasure["freezes"];
  for (const k of CHAINS) {
    const chainId = BigInt(d.vaults[k].chainId);
    let callbackTx: Hex | null = null;
    let blockTs: number | null = null;
    try {
      const conf = await waitLasnaEvent(
        d,
        f.log.blockNumber!,
        (e) => e.eventName === "FreezeConfirmed" && e.args.incident === incident && e.args.chainId === chainId,
        60_000,
      );
      if (conf.event.eventName === "FreezeConfirmed") {
        callbackTx = uintToHex(conf.event.args.confirmTx);
        const r = await destClient(k).getTransactionReceipt({ hash: callbackTx });
        blockTs = Number((await destClient(k).getBlock({ blockNumber: r.blockNumber })).timestamp);
      }
    } catch {
      // acknowledgement not seen in time; the freeze itself was still observed by polling
    }
    freezes[k] = { seenAt: freezeWall[k], callbackTx, blockTs };
  }
  const m: LoopMeasure = {
    originChain,
    originTx,
    sentAt,
    includedAt: inc.at,
    originBlockTs: inc.blockTs,
    incident: Number(incident),
    reason: f.event.args.reason,
    reactiveTx: f.log.transactionHash!,
    firedSeenAt: f.seenAt,
    firedBlockTs: f.blockTs,
    freezes,
  };
  return m;
}

export function summarize(m: LoopMeasure): string {
  const lines = [
    `origin ${m.originChain} included ${m.includedAt - m.sentAt} ms after send`,
    `reactive fire seen ${m.firedSeenAt - m.includedAt} ms after inclusion (block ts +${m.firedBlockTs - m.originBlockTs}s)`,
  ];
  for (const k of CHAINS) {
    const f = m.freezes[k];
    lines.push(
      `${k} frozen ${f.seenAt - m.includedAt} ms after origin inclusion` +
        (f.blockTs !== null ? ` (block ts +${f.blockTs - m.originBlockTs}s)` : ""),
    );
  }
  return lines.join("\n");
}

export { tripwireAbi };
