// Deploys the whole Tripwire fleet: the reactive contract on Lasna, a test dollar and a vault on each destination
// chain, then wires subscriptions and the payee allowlist. Safe to rerun: finished steps are read back from the
// partial deployment file and skipped.
//
//   node src/deploy.ts [--react-eth 0.05] [--tripwire-fund 2] [--vault-fund 0.002]
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEther, formatEther, parseAbi, type Address, type Hex } from "viem";
import { tripwireAbi, tripwireVaultAbi, mockUSDAbi } from "./abi.ts";
import {
  DEPLOYMENT_PATH, DESTINATIONS, REACTIVE_FAUCET_BASE, saveDeployment, addressOf, account, lasnaClient, lasnaWallet, LASNA_TIP,
  destClient, destWallet, lasnaTx, destTx, type ChainKey, type Deployment,
} from "./config.ts";

const bytecode = JSON.parse(readFileSync(new URL("./bytecode.json", import.meta.url), "utf8")) as Record<string, Hex>;
const PARTIAL = DEPLOYMENT_PATH.replace(/\.json$/, ".partial.json");

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const RULES = {
  budget: 500_000_000n, // 500 tUSD across all chains per hour
  window: 3600,
  burstMax: 4, // more than 4 payments across chains inside a minute trips
  burstWindow: 60,
  allowlistOn: true,
  doublePayOn: true,
} as const;
const CAP = 200_000_000n; // 200 tUSD per payment, enforced locally by each vault
const VAULT_TOPUP = 2_000_000_000n;

type Partial = Record<string, unknown>;
const state: Partial = existsSync(PARTIAL) ? JSON.parse(readFileSync(PARTIAL, "utf8")) : {};
const save = () => writeFileSync(PARTIAL, JSON.stringify(state, null, 2));

const owner = account("deployer");
const roles = {
  owner: owner.address,
  agent: addressOf("agent"),
  hosting: addressOf("hosting"),
  api: addressOf("api"),
  safe: addressOf("safe"),
  attacker: addressOf("attacker"),
};

async function ensureReact(): Promise<void> {
  const lc = lasnaClient();
  const bal = await lc.getBalance({ address: owner.address });
  const want = parseEther(arg("tripwire-fund", "2")) + parseEther("1");
  console.log(`Lasna balance ${formatEther(bal)} lREACT, want ${formatEther(want)}`);
  if (bal >= want) return;
  const eth = parseEther(arg("react-eth", "0.05"));
  const bc = destClient("base");
  const bw = destWallet("base", "deployer");
  const hash = await bw.writeContract({
    address: REACTIVE_FAUCET_BASE,
    abi: parseAbi(["function request(address) payable"]),
    functionName: "request",
    args: [owner.address],
    value: eth,
  });
  await bc.waitForTransactionReceipt({ hash });
  console.log(`Faucet request ${formatEther(eth)} ETH: ${destTx("base", hash)}`);
  state.faucetTx = hash;
  save();
  for (let i = 0; i < 120; i++) {
    const b = await lc.getBalance({ address: owner.address });
    if (b > bal) {
      console.log(`lREACT arrived: ${formatEther(b)}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("lREACT did not arrive within 10 minutes");
}

async function deployTripwire(): Promise<{ address: Address; block: number; tx: Hex }> {
  if (state.tripwire) return state.tripwire as { address: Address; block: number; tx: Hex };
  const lc = lasnaClient();
  const lw = lasnaWallet("deployer");
  const hash = await lw.deployContract({
    maxPriorityFeePerGas: LASNA_TIP,
    abi: tripwireAbi,
    bytecode: bytecode.Tripwire,
    args: [owner.address, RULES],
    value: parseEther(arg("tripwire-fund", "2")),
  });
  const r = await lc.waitForTransactionReceipt({ hash });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`Tripwire deploy failed ${hash}`);
  const out = { address: r.contractAddress, block: Number(r.blockNumber), tx: hash };
  console.log(`Tripwire ${out.address} ${lasnaTx(hash)}`);
  state.tripwire = out;
  save();
  return out;
}

async function deployChain(key: ChainKey, tripwire: Address) {
  const k = `vault_${key}`;
  if (state[k]) return state[k] as Deployment["vaults"][ChainKey];
  const d = DESTINATIONS[key];
  const c = destClient(key);
  const w = destWallet(key, "deployer");
  const tokenTx = await w.deployContract({ abi: mockUSDAbi, bytecode: bytecode.MockUSD, args: [] });
  const tr = await c.waitForTransactionReceipt({ hash: tokenTx });
  const token = tr.contractAddress!;
  console.log(`${key} MockUSD ${token} ${destTx(key, tokenTx)}`);
  const vaultTx = await w.deployContract({
    abi: tripwireVaultAbi,
    bytecode: bytecode.TripwireVault,
    args: [d.callbackProxy, tripwire, token, owner.address, roles.agent, CAP, roles.safe, true],
    value: parseEther(arg("vault-fund", "0.002")),
  });
  const vr = await c.waitForTransactionReceipt({ hash: vaultTx });
  if (vr.status !== "success" || !vr.contractAddress) throw new Error(`vault deploy failed ${vaultTx}`);
  const vault = vr.contractAddress;
  console.log(`${key} TripwireVault ${vault} ${destTx(key, vaultTx)}`);
  const mint = await w.writeContract({ address: token, abi: mockUSDAbi, functionName: "mint", args: [vault, VAULT_TOPUP] });
  await c.waitForTransactionReceipt({ hash: mint });
  const out = { chainId: d.chain.id, vault, token, block: Number(vr.blockNumber), tx: vaultTx, tokenTx };
  state[k] = out;
  save();
  return out;
}

async function fundAgent(key: ChainKey) {
  const c = destClient(key);
  const bal = await c.getBalance({ address: roles.agent });
  const want = parseEther("0.0005");
  if (bal >= want) return;
  const w = destWallet(key, "deployer");
  const hash = await w.sendTransaction({ to: roles.agent, value: want - bal });
  await c.waitForTransactionReceipt({ hash });
  console.log(`funded agent gas on ${key}`);
}

async function wire(tripwire: Address, vaults: Deployment["vaults"]) {
  const lc = lasnaClient();
  const lw = lasnaWallet("deployer");
  const count = await lc.readContract({ address: tripwire, abi: tripwireAbi, functionName: "vaultCount" });
  if (count === 0n) {
    for (const key of ["base", "unichain"] as ChainKey[]) {
      const hash = await lw.writeContract({
        maxPriorityFeePerGas: LASNA_TIP,
        address: tripwire,
        abi: tripwireAbi,
        functionName: "addVault",
        args: [BigInt(vaults[key].chainId), vaults[key].vault],
      });
      await lc.waitForTransactionReceipt({ hash });
      console.log(`addVault ${key} ${lasnaTx(hash)}`);
      state[`addVault_${key}`] = hash;
      save();
    }
  }
  if (!(await lc.readContract({ address: tripwire, abi: tripwireAbi, functionName: "allowed", args: [roles.hosting] }))) {
    const hash = await lw.writeContract({
        maxPriorityFeePerGas: LASNA_TIP,
      address: tripwire,
      abi: tripwireAbi,
      functionName: "setAllowed",
      args: [[roles.hosting, roles.api], true],
    });
    await lc.waitForTransactionReceipt({ hash });
    console.log(`allowlist set ${lasnaTx(hash)}`);
  }
}

async function main() {
  await ensureReact();
  const tw = await deployTripwire();
  const vaults = {
    base: await deployChain("base", tw.address),
    unichain: await deployChain("unichain", tw.address),
  };
  await wire(tw.address, vaults);
  await fundAgent("base");
  await fundAgent("unichain");
  const dep: Deployment = {
    network: "testnet",
    tripwire: tw,
    vaults,
    roles,
    rules: { ...RULES, budget: RULES.budget.toString() },
  };
  saveDeployment(dep);
  console.log(`deployment saved to ${DEPLOYMENT_PATH}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
