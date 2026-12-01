// Network, deployment and key configuration shared by every script.
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Chain, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { baseSepolia, unichainSepolia } from "viem/chains";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "Lasna REACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC ?? "https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
  testnet: true,
});

export type ChainKey = "base" | "unichain";

export interface Destination {
  key: ChainKey;
  chain: Chain;
  rpc: string;
  callbackProxy: Address;
  explorer: string;
}

/** Destination chains guarded by Tripwire, with Reactive callback proxies from the official docs. */
export const DESTINATIONS: Record<ChainKey, Destination> = {
  base: {
    key: "base",
    chain: baseSepolia,
    rpc: process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org",
    callbackProxy: "0x476F44b11F5C942c58f4c8E3d0300E5710743585",
    explorer: "https://sepolia.basescan.org",
  },
  unichain: {
    key: "unichain",
    chain: unichainSepolia,
    rpc: process.env.UNICHAIN_SEPOLIA_RPC ?? "https://sepolia.unichain.org",
    callbackProxy: "0x775c9B990ADe401060B78D0e98684eEf8d2466C1",
    explorer: "https://sepolia.uniscan.xyz",
  },
};

/** Reactive faucet on Base Sepolia: 1 ETH buys 100 lREACT, at most 5 ETH per request. */
export const REACTIVE_FAUCET_BASE: Address = "0x2afaFD298b23b62760711756088F75B7409f5967";

export interface Deployment {
  network: "testnet";
  tripwire: { address: Address; block: number; tx: Hex };
  vaults: Record<ChainKey, { chainId: number; vault: Address; token: Address; block: number; tx: Hex; tokenTx: Hex }>;
  roles: { owner: Address; agent: Address; hosting: Address; api: Address; safe: Address; attacker: Address };
  rules: { budget: string; window: number; burstMax: number; burstWindow: number; allowlistOn: boolean; doublePayOn: boolean };
}

export const DEPLOYMENT_PATH = process.env.TRIPWIRE_DEPLOYMENT ?? join(ROOT, "deployments", "testnet.json");

export function loadDeployment(): Deployment {
  if (!existsSync(DEPLOYMENT_PATH)) throw new Error(`No deployment at ${DEPLOYMENT_PATH}. Run npm run deploy first.`);
  return JSON.parse(readFileSync(DEPLOYMENT_PATH, "utf8")) as Deployment;
}

export function saveDeployment(d: Deployment): void {
  mkdirSync(dirname(DEPLOYMENT_PATH), { recursive: true });
  writeFileSync(DEPLOYMENT_PATH, JSON.stringify(d, null, 2) + "\n");
}

/** Keys live outside the repo, one file per role, readable only by the owner of the box. */
export const SECRETS_DIR = process.env.TRIPWIRE_SECRETS ?? join(ROOT, "..", "reactive-secrets");

export function account(role: string): PrivateKeyAccount {
  const envKey = process.env[`TRIPWIRE_${role.toUpperCase()}_KEY`];
  const raw = envKey ?? readFileSync(join(SECRETS_DIR, `${role}.key`), "utf8").trim();
  const hex = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  return privateKeyToAccount(hex);
}

export function addressOf(role: string): Address {
  const p = join(SECRETS_DIR, `${role}.addr`);
  if (existsSync(p)) return readFileSync(p, "utf8").trim() as Address;
  return account(role).address;
}

const POLL = Number(process.env.TRIPWIRE_POLL_MS ?? 150);

export function lasnaClient() {
  return createPublicClient({ chain: lasna, transport: http(lasna.rpcUrls.default.http[0]), pollingInterval: POLL });
}

export function destClient(key: ChainKey) {
  const d = DESTINATIONS[key];
  return createPublicClient({ chain: d.chain, transport: http(d.rpc), pollingInterval: POLL });
}

/** Lasna refuses transactions with a zero priority tip, and its node suggests zero, so every Lasna write sets this. */
export const LASNA_TIP = 1_000_000_000n;

export function lasnaWallet(role: string) {
  return createWalletClient({ chain: lasna, transport: http(lasna.rpcUrls.default.http[0]), account: account(role) });
}

export function destWallet(key: ChainKey, role: string) {
  const d = DESTINATIONS[key];
  return createWalletClient({ chain: d.chain, transport: http(d.rpc), account: account(role) });
}

export const lasnaTx = (h: string) => `${lasna.blockExplorers.default.url}/tx/${h}`;
export const destTx = (key: ChainKey, h: string) => `${DESTINATIONS[key].explorer}/tx/${h}`;

export const REASONS: Record<number, string> = {
  1: "PANIC",
  2: "UNLISTED_PAYEE",
  3: "DOUBLE_PAY",
  4: "GLOBAL_BUDGET",
  5: "BURST",
  6: "MANUAL",
};

export const fmtUsd = (v: bigint) => (Number(v) / 1e6).toFixed(2);
