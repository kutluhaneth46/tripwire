import { defineChain, type Address, type Chain } from "viem";
import { baseSepolia, unichainSepolia } from "viem/chains";
import deployment from "./deployment.json";

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "Lasna REACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
  testnet: true,
});

export type ChainKey = "base" | "unichain";
export const CHAIN_KEYS: ChainKey[] = ["base", "unichain"];

export interface ChainMeta {
  key: ChainKey;
  name: string;
  short: string;
  chain: Chain;
  rpc: string;
  explorer: string;
  color: string;
}

export const CHAINS: Record<ChainKey, ChainMeta> = {
  base: {
    key: "base",
    name: "Base Sepolia",
    short: "Base",
    chain: baseSepolia,
    rpc: process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org",
    explorer: "https://sepolia.basescan.org",
    color: "#3d8bff",
  },
  unichain: {
    key: "unichain",
    name: "Unichain Sepolia",
    short: "Unichain",
    chain: unichainSepolia,
    rpc: process.env.UNICHAIN_SEPOLIA_RPC ?? "https://sepolia.unichain.org",
    explorer: "https://sepolia.uniscan.xyz",
    color: "#ff4fd8",
  },
};

export const LASNA_RPC = process.env.LASNA_RPC ?? "https://lasna-rpc.rnk.dev/";
export const LASNA_EXPLORER = "https://lasna.reactscan.net";

export interface Deployment {
  tripwire: { address: Address; block: number; tx: `0x${string}` };
  vaults: Record<ChainKey, { chainId: number; vault: Address; token: Address; block: number; tx: `0x${string}`; tokenTx: `0x${string}` }>;
  roles: { owner: Address; agent: Address; hosting: Address; api: Address; safe: Address; attacker: Address };
  rules: { budget: string; window: number; burstMax: number; burstWindow: number; allowlistOn: boolean; doublePayOn: boolean };
}

export const DEPLOYMENT = deployment as unknown as Deployment;

export const chainKeyById = (id: number | bigint): ChainKey | null => {
  const n = Number(id);
  if (n === CHAINS.base.chain.id) return "base";
  if (n === CHAINS.unichain.chain.id) return "unichain";
  return null;
};

export const lasnaTx = (h: string) => `${LASNA_EXPLORER}/tx/${h}`;
export const lasnaAddr = (a: string) => `${LASNA_EXPLORER}/address/${a}`;
export const chainTx = (k: ChainKey, h: string) => `${CHAINS[k].explorer}/tx/${h}`;
export const chainAddr = (k: ChainKey, a: string) => `${CHAINS[k].explorer}/address/${a}`;

export const REPO = "https://github.com/kutluhaneth46/tripwire";
export const DEMO = "https://youtu.be/YPknBQr2lD0";

export const LINKS = {
  x: "https://x.com/kutluhaneth",
  telegram: "https://t.me/kutluhaneth",
  github: "https://github.com/kutluhaneth46",
  site: "https://kutluhaneth.com",
};

export const REASONS: Record<number, { code: string; label: string; blurb: string }> = {
  1: { code: "PANIC", label: "Panic button", blurb: "The owner pressed panic on one chain." },
  2: { code: "UNLISTED_PAYEE", label: "Unlisted payee", blurb: "A payment went to an address outside the shared allowlist." },
  3: { code: "DOUBLE_PAY", label: "Double payment", blurb: "The same invoice was paid on two chains." },
  4: { code: "GLOBAL_BUDGET", label: "Budget across chains", blurb: "Spend across all chains passed the rolling budget." },
  5: { code: "BURST", label: "Payment burst", blurb: "Too many payments across chains in a short window." },
  6: { code: "MANUAL", label: "Manual", blurb: "The owner fired the tripwire from Reactive Network." },
};

export const KNOWN: Record<string, string> = Object.fromEntries(
  Object.entries(DEPLOYMENT.roles).map(([k, v]) => [v.toLowerCase(), k]),
);
