import type { ChainKey } from "./config";

export interface FeedEvent {
  id: string;
  name: string;
  block: number;
  ts: number;
  tx: string;
  args: Record<string, string | number | boolean>;
}

export interface Incident {
  incident: number;
  reason: number;
  originChain: ChainKey | null;
  originChainId: number;
  originTx: string;
  originTs: number | null;
  detail: string;
  fireTx: string;
  fireTs: number;
  freezes: Partial<Record<ChainKey, { sentTx: string; confirmTx?: string; confirmTs?: number | null; elapsed?: number }>>;
  rearm?: { tx: string; ts: number; chain: ChainKey | null; originTx: string };
  released: Partial<Record<ChainKey, { tx: string; ts: number }>>;
}

export interface VaultView {
  address: string;
  token: string;
  frozen: boolean;
  incident: number;
  balance: string;
  seq: number;
  totalPaid: string;
  cap: string;
  gas: string;
}

export interface LiveState {
  now: number;
  head: number;
  tripwire: {
    address: string;
    tripped: boolean;
    incident: number;
    tripReason: number;
    trippedAt: number;
    windowSpent: string;
    burstCount: number;
    paymentsSeen: number;
    volumeSeen: string;
    balance: string;
    rules: { budget: string; window: number; burstMax: number; burstWindow: number; allowlistOn: boolean; doublePayOn: boolean };
    allowlist: string[];
  };
  vaults: Record<ChainKey, VaultView>;
  events: FeedEvent[];
  incidents: Incident[];
  error?: string;
}
