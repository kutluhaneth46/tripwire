// Local stand in for Reactive Network, for development without testnet funds.
// Starts nothing itself: run three anvil nodes first (see README), then this script
//   1. etches the mock system contract at 0x8888... on the local Lasna and mock callback proxies on the
//      local destination chains, and funds the role accounts,
//   2. with --relay, keeps relaying: vault logs -> Tripwire.react() as the system contract, and requested
//      callbacks -> destination vaults through the mock proxy, which injects the sender like the real network.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, createTestClient, createWalletClient, http, parseEther, type Address, type Hex, type Log } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ROOT, DESTINATIONS, lasna, addressOf, loadDeployment, type ChainKey } from "../src/config.ts";
import { tripwireAbi } from "../src/abi.ts";

const SYSTEM: Address = "0x8888888888888888888888888888888888888888";
const art = (p: string) => JSON.parse(readFileSync(join(ROOT, "contracts", "out", p), "utf8"));
const sysArt = art("MockSystem.sol/MockSystem.json");
const proxyArt = art("MockProxy.sol/MockProxy.json");
const RELAYER = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"); // anvil #0

const nodes = {
  lasna: lasna.rpcUrls.default.http[0],
  base: DESTINATIONS.base.rpc,
  unichain: DESTINATIONS.unichain.rpc,
};

async function setup() {
  const roles = ["deployer", "agent", "hosting", "api", "safe", "attacker"].map(addressOf);
  for (const [name, url] of Object.entries(nodes)) {
    const t = createTestClient({ mode: "anvil", transport: http(url) });
    for (const r of roles) await t.setBalance({ address: r, value: parseEther("100") });
    if (name === "lasna") await t.setCode({ address: SYSTEM, bytecode: sysArt.deployedBytecode.object as Hex });
    else await t.setCode({ address: DESTINATIONS[name as ChainKey].callbackProxy, bytecode: proxyArt.deployedBytecode.object as Hex });
  }
  console.log("local network ready");
}

async function relay() {
  const d = loadDeployment();
  const lp = createPublicClient({ transport: http(nodes.lasna) });
  const lt = createTestClient({ mode: "anvil", transport: http(nodes.lasna) });
  await lt.impersonateAccount({ address: SYSTEM });
  await lt.setBalance({ address: SYSTEM, value: parseEther("1000") });
  const sysWallet = createWalletClient({ transport: http(nodes.lasna), account: SYSTEM });
  const cursors: Record<ChainKey, bigint> = { base: 0n, unichain: 0n };
  for (const k of ["base", "unichain"] as ChainKey[]) {
    cursors[k] = await createPublicClient({ transport: http(nodes[k]) }).getBlockNumber();
  }
  console.log("relaying");
  for (;;) {
    for (const k of ["base", "unichain"] as ChainKey[]) {
      const c = createPublicClient({ transport: http(nodes[k]) });
      const head = await c.getBlockNumber();
      if (head < cursors[k]) continue;
      const logs: Log[] = await c.getLogs({ address: d.vaults[k].vault, fromBlock: cursors[k], toBlock: head });
      cursors[k] = head + 1n;
      for (const l of logs) {
        const rec = {
          chainId: BigInt(d.vaults[k].chainId),
          contractAddress: l.address,
          topic0: l.topics[0] ? BigInt(l.topics[0]) : 0n,
          topic1: l.topics[1] ? BigInt(l.topics[1]) : 0n,
          topic2: l.topics[2] ? BigInt(l.topics[2]) : 0n,
          topic3: l.topics[3] ? BigInt(l.topics[3]) : 0n,
          data: l.data,
          blockNumber: l.blockNumber!,
          opCode: BigInt(l.topics.length),
          blockHash: BigInt(l.blockHash!),
          txHash: BigInt(l.transactionHash!),
          logIndex: BigInt(l.logIndex!),
        };
        const h = await sysWallet.writeContract({ address: d.tripwire.address, abi: tripwireAbi, functionName: "react", args: [rec], gas: 900_000n, chain: null });
        await lp.waitForTransactionReceipt({ hash: h });
      }
    }
    const pending = (await lp.readContract({ address: SYSTEM, abi: sysArt.abi, functionName: "drain" })) as {
      chainId: bigint; recipient: Address; gasLimit: bigint; payload: Hex; requester: Address;
    }[];
    if (pending.length) {
      const h = await sysWallet.writeContract({ address: SYSTEM, abi: sysArt.abi, functionName: "drain", chain: null });
      await lp.waitForTransactionReceipt({ hash: h });
      for (const cb of pending) {
        const k: ChainKey = Number(cb.chainId) === DESTINATIONS.base.chain.id ? "base" : "unichain";
        const w = createWalletClient({ transport: http(nodes[k]), account: RELAYER });
        const tx = await w.writeContract({
          address: DESTINATIONS[k].callbackProxy, abi: proxyArt.abi, functionName: "deliver",
          args: [cb.recipient, cb.payload, cb.requester, cb.gasLimit], gas: 1_000_000n, chain: null,
        });
        await createPublicClient({ transport: http(nodes[k]) }).waitForTransactionReceipt({ hash: tx });
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

if (process.argv.includes("--relay")) relay();
else setup();
