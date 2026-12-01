// Live scenarios against the deployed fleet, each measuring the full reactive loop.
//
//   node src/scenario.ts normal | leak | double | budget | burst | panic | all
//
// Every run is written to agent/runs/<time>-<name>.json and merged into web/public/runs.json for the dashboard.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { keccak256, toHex, type Hex } from "viem";
import { agentPay, ownerCall, topUp, uintToHex, vaultState, loadDeployment, CHAINS } from "./chain.ts";
import { ROOT, DEPLOYMENT_PATH, destTx, lasnaClient, lasnaTx, REASONS, type ChainKey } from "./config.ts";
import { measureIncident, summarize, waitIncluded, waitLasnaEvent, waitVaultFrozen, type LoopMeasure } from "./latency.ts";

const d = loadDeployment();
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
const ref = (s: string) => keccak256(toHex(`${s}-${Date.now()}`));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Step {
  label: string;
  chain: ChainKey | "lasna";
  tx: Hex;
  url: string;
}

interface Run {
  id: string;
  scenario: string;
  startedAt: string;
  steps: Step[];
  loop?: LoopMeasure;
  release?: { requestTx: Hex; requestChain: ChainKey; includedAt: number; releasedAt: Record<ChainKey, number> };
  observe?: { originTx: Hex; chain: ChainKey; includedAt: number; seenAt: number; reactiveTx: Hex; originBlockTs: number; seenBlockTs: number };
  blocked?: { chain: ChainKey; tx: Hex; status: string };
}

function step(run: Run, label: string, chain: ChainKey | "lasna", tx: Hex) {
  const url = chain === "lasna" ? lasnaTx(tx) : destTx(chain, tx);
  run.steps.push({ label, chain, tx, url });
  console.log(`  ${label}: ${url}`);
}

async function preflight() {
  for (const k of CHAINS) {
    const s = await vaultState(d, k);
    if (s.frozen) throw new Error(`${k} vault is frozen (incident ${s.incident}); run owner.ts rearm first`);
    await topUp(d, k, 1_000_000_000n, 2_000_000_000n);
  }
}

async function trip(run: Run, chain: ChainKey, hash: Hex, sentAt: number, from: bigint) {
  const m = await measureIncident(d, chain, hash, sentAt, from);
  run.loop = m;
  step(run, `Reactive fired incident ${m.incident} (${REASONS[m.reason]})`, "lasna", m.reactiveTx);
  for (const k of CHAINS) if (m.freezes[k].callbackTx) step(run, `Freeze callback on ${k}`, k, m.freezes[k].callbackTx!);
  console.log(summarize(m));
}

async function rearm(run: Run, chain: ChainKey) {
  // For screen recordings: hold the frozen state until a gate file appears, so the narration can catch up.
  const gate = process.env.TRIPWIRE_REARM_GATE;
  if (gate) while (!existsSync(gate)) await sleep(200);
  await sleep(2000);
  const { hash } = await ownerCall(d, chain, "requestRearm");
  const inc = await waitIncluded(chain, hash);
  step(run, `Owner rearm requested on ${chain}`, chain, hash);
  const releasedAt = Object.fromEntries(
    await Promise.all(CHAINS.map(async (k) => [k, await waitVaultFrozen(d, k, false)] as const)),
  ) as Record<ChainKey, number>;
  run.release = { requestTx: hash, requestChain: chain, includedAt: inc.at, releasedAt };
  for (const k of CHAINS) console.log(`  ${k} released ${releasedAt[k] - inc.at} ms after the rearm request`);
  for (const k of CHAINS) await topUp(d, k, 1_000_000_000n, 2_000_000_000n);
}

const scenarios: Record<string, (run: Run) => Promise<void>> = {
  async normal(run) {
    const from = await lasnaClient().getBlockNumber();
    const r1 = await agentPay(d, "base", d.roles.hosting, 120_000_000n, ref("HOST-DEC"));
    const inc = await waitIncluded("base", r1.hash);
    step(run, "Agent pays hosting 120 tUSD on Base", "base", r1.hash);
    const seen = await waitLasnaEvent(d, from, (e) => e.eventName === "PaymentSeen" && uintToHex(e.args.originTx) === r1.hash);
    step(run, "Reactive sees it and updates the cross chain budget", "lasna", seen.log.transactionHash!);
    run.observe = {
      originTx: r1.hash, chain: "base", includedAt: inc.at, seenAt: seen.seenAt,
      reactiveTx: seen.log.transactionHash!, originBlockTs: inc.blockTs, seenBlockTs: seen.blockTs,
    };
    console.log(`  observed on Reactive ${seen.seenAt - inc.at} ms after inclusion`);
    const r2 = await agentPay(d, "unichain", d.roles.api, 45_500_000n, ref("API-DEC"));
    await waitIncluded("unichain", r2.hash);
    step(run, "Agent pays the model API 45.50 tUSD on Unichain", "unichain", r2.hash);
  },

  async leak(run) {
    // The agent key leaks. The attacker drains Base first, planning Unichain next.
    const from = await lasnaClient().getBlockNumber();
    const { hash, sentAt } = await agentPay(d, "base", d.roles.attacker, 200_000_000n, ref("DRAIN-1"));
    step(run, "Leaked key pays the attacker 200 tUSD on Base", "base", hash);
    await trip(run, "base", hash, sentAt, from);
    const blocked = await agentPay(d, "unichain", d.roles.attacker, 200_000_000n, ref("DRAIN-2"), { force: true });
    const r = await waitIncluded("unichain", blocked.hash);
    run.blocked = { chain: "unichain", tx: blocked.hash, status: r.receipt.status };
    step(run, `Attacker tries Unichain next: ${r.receipt.status === "reverted" ? "refused, vault frozen" : r.receipt.status}`, "unichain", blocked.hash);
    await rearm(run, "unichain");
  },

  async double(run) {
    const from = await lasnaClient().getBlockNumber();
    const invoice = ref("INV-4417");
    const a = await agentPay(d, "base", d.roles.hosting, 60_000_000n, invoice);
    await waitIncluded("base", a.hash);
    step(run, "Agent pays invoice INV-4417 on Base", "base", a.hash);
    await sleep(4000);
    const b = await agentPay(d, "unichain", d.roles.hosting, 60_000_000n, invoice);
    step(run, "A confused agent pays INV-4417 again on Unichain", "unichain", b.hash);
    await trip(run, "unichain", b.hash, b.sentAt, from);
    await rearm(run, "base");
  },

  async budget(run) {
    const from = await lasnaClient().getBlockNumber();
    const plan: [ChainKey, bigint][] = [["base", 190_000_000n], ["unichain", 190_000_000n], ["base", 150_000_000n]];
    let last: { hash: Hex; sentAt: number; chain: ChainKey } | null = null;
    for (const [k, amt] of plan) {
      const r = await agentPay(d, k, d.roles.api, amt, ref("BULK"));
      await waitIncluded(k, r.hash);
      step(run, `Agent pays ${Number(amt) / 1e6} tUSD on ${k}`, k, r.hash);
      last = { ...r, chain: k };
      await sleep(2500);
    }
    await trip(run, last!.chain, last!.hash, last!.sentAt, from);
    await rearm(run, "base");
  },

  async burst(run) {
    const from = await lasnaClient().getBlockNumber();
    let last: { hash: Hex; sentAt: number; chain: ChainKey } | null = null;
    for (let i = 0; i < 5; i++) {
      const k: ChainKey = i % 2 === 0 ? "base" : "unichain";
      const r = await agentPay(d, k, d.roles.hosting, 2_000_000n, ref(`LOOP-${i}`));
      await waitIncluded(k, r.hash);
      step(run, `Looping agent payment ${i + 1} on ${k}`, k, r.hash);
      last = { ...r, chain: k };
      await sleep(1200);
    }
    await trip(run, last!.chain, last!.hash, last!.sentAt, from);
    await rearm(run, "unichain");
  },

  async panic(run) {
    const from = await lasnaClient().getBlockNumber();
    const { hash, sentAt } = await ownerCall(d, "unichain", "panic");
    step(run, "Owner presses panic on Unichain", "unichain", hash);
    await trip(run, "unichain", hash, sentAt, from);
    await rearm(run, "base");
  },
};

async function runOne(name: string): Promise<Run> {
  console.log(`\n== ${name}`);
  await preflight();
  const run: Run = { id: `${stamp()}-${name}`, scenario: name, startedAt: new Date().toISOString(), steps: [] };
  await scenarios[name](run);
  // local development runs stay next to the local deployment file
  const local = process.env.TRIPWIRE_DEPLOYMENT !== undefined;
  const runsDir = local ? dirname(DEPLOYMENT_PATH) : join(ROOT, "agent", "runs");
  mkdirSync(runsDir, { recursive: true });
  writeFileSync(join(runsDir, `${run.id}.json`), JSON.stringify(run, null, 2));
  const pub = local ? join(runsDir, "runs.json") : join(ROOT, "web", "public", "runs.json");
  const all: Run[] = existsSync(pub) ? JSON.parse(readFileSync(pub, "utf8")) : [];
  all.unshift(run);
  writeFileSync(pub, JSON.stringify(all.slice(0, 60), null, 2));
  return run;
}

async function main() {
  const name = process.argv[2];
  const order = ["normal", "leak", "double", "budget", "burst", "panic"];
  if (name === "all") {
    for (const n of order) await runOne(n);
  } else if (scenarios[name]) {
    await runOne(name);
  } else {
    console.log(`usage: scenario.ts ${order.join(" | ")} | all`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
