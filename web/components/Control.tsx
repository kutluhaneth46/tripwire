"use client";
import { useState } from "react";
import { createWalletClient, custom, type Address, type Chain, type EIP1193Provider } from "viem";
import { tripwireAbi, tripwireVaultAbi } from "@/lib/abi";
import { CHAINS, CHAIN_KEYS, DEMO, DEPLOYMENT, chainTx, lasna, lasnaTx, type ChainKey } from "@/lib/config";
import { short } from "@/lib/format";
import { useLive } from "@/lib/useLive";

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

async function switchTo(p: EIP1193Provider, chain: Chain) {
  const id = `0x${chain.id.toString(16)}`;
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: id }] });
  } catch {
    await p.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: id,
        chainName: chain.name,
        nativeCurrency: chain.nativeCurrency,
        rpcUrls: [chain.rpcUrls.default.http[0]],
        blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : [],
      }],
    });
  }
}

export function Control() {
  const { state: s } = useLive(2500);
  const [account, setAccount] = useState<Address | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; href?: string } | null>(null);
  const owner = DEPLOYMENT.roles.owner;
  const isOwner = account?.toLowerCase() === owner.toLowerCase();

  const connect = async () => {
    if (!window.ethereum) {
      setToast({ text: "No browser wallet found. Install one to use the owner console." });
      return;
    }
    const [a] = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
    setAccount(a);
  };

  const run = async (label: string, chain: Chain, write: (w: ReturnType<typeof createWalletClient>) => Promise<`0x${string}`>, href: (h: string) => string) => {
    if (!window.ethereum || !account) return;
    setBusy(label);
    try {
      await switchTo(window.ethereum, chain);
      const w = createWalletClient({ account, chain, transport: custom(window.ethereum) });
      const h = await write(w);
      setToast({ text: `${label} sent. Watch the Live page react.`, href: href(h) });
    } catch (e) {
      setToast({ text: `${label} failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}` });
    } finally {
      setBusy(null);
    }
  };

  const vaultCall = (k: ChainKey, fn: "panic" | "requestRearm" | "ownerRelease", label: string) =>
    run(label, CHAINS[k].chain, (w) => w.writeContract({ address: DEPLOYMENT.vaults[k].vault, abi: tripwireVaultAbi, functionName: fn, chain: CHAINS[k].chain, account: account! }), (h) => chainTx(k, h));

  const lasnaCall = (fn: "ownerFire" | "ownerRearm", label: string) =>
    run(label, lasna, (w) => w.writeContract({ address: DEPLOYMENT.tripwire.address, abi: tripwireAbi, functionName: fn, chain: lasna, account: account!, maxPriorityFeePerGas: 1_000_000_000n }), lasnaTx);

  return (
    <>
      <div className="lede" style={{ marginBottom: 18 }}>
        <h1 style={{ fontSize: 34 }}>Owner console</h1>
        <p>The buttons I would reach for at three in the morning. Panic on any chain freezes every chain. Rearm on any chain reopens every chain. Local release works even if Reactive Network were down, so my funds are never locked.</p>
      </div>

      <div className="panel row between wrap" style={{ marginBottom: 18 }}>
        <div>
          <div className="muted" style={{ fontSize: 13 }}>Owner of every vault and of the reactive contract</div>
          <code>{owner}</code>
        </div>
        {account ? (
          <span className={`tag ${isOwner ? "armed" : ""}`}>{isOwner ? "connected as owner" : `connected ${short(account, 4)}, read only`}</span>
        ) : (
          <button className="btn" onClick={connect}>Connect wallet</button>
        )}
      </div>
      {account && !isOwner && (
        <div className="notice" style={{ marginBottom: 18 }}>
          This wallet is not the owner, so the contracts would refuse these calls. Every action here is also shown live on the Live page and in the <a className="link" href={DEMO} target="_blank" rel="noreferrer">demo video</a>, and the whole flow can be reproduced with the scripts in the repository.
        </div>
      )}

      <section className="grid g3">
        {CHAIN_KEYS.map((k) => {
          const v = s?.vaults[k];
          return (
            <div key={k} className="panel">
              <h3 style={{ color: CHAINS[k].color }}>{CHAINS[k].name}</h3>
              <p className="muted" style={{ marginTop: 0 }}>{v ? (v.frozen ? `Frozen by incident ${v.incident}` : "Open") : "…"}</p>
              <div className="grid">
                <button className="btn danger" disabled={!isOwner || !!busy} onClick={() => vaultCall(k, "panic", `Panic on ${CHAINS[k].short}`)}>
                  Panic: freeze every chain
                </button>
                <button className="btn go" disabled={!isOwner || !!busy || !s?.tripwire.tripped} onClick={() => vaultCall(k, "requestRearm", `Rearm from ${CHAINS[k].short}`)}>
                  Rearm every chain from here
                </button>
                <button className="btn" disabled={!isOwner || !!busy || !v?.frozen} onClick={() => vaultCall(k, "ownerRelease", `Local release on ${CHAINS[k].short}`)}>
                  Local release (escape hatch)
                </button>
              </div>
            </div>
          );
        })}
        <div className="panel">
          <h3 style={{ color: "var(--react)" }}>Reactive Lasna</h3>
          <p className="muted" style={{ marginTop: 0 }}>{s ? (s.tripwire.tripped ? `Tripped, incident ${s.tripwire.incident}` : "Armed") : "…"}</p>
          <div className="grid">
            <button className="btn danger" disabled={!isOwner || !!busy || !!s?.tripwire.tripped} onClick={() => lasnaCall("ownerFire", "Fire from Lasna")}>Fire from Reactive</button>
            <button className="btn go" disabled={!isOwner || !!busy || !s?.tripwire.tripped} onClick={() => lasnaCall("ownerRearm", "Rearm from Lasna")}>Rearm from Reactive</button>
          </div>
        </div>
      </section>
      {busy && <div className="toast">Waiting for your wallet: {busy}…</div>}
      {toast && !busy && (
        <div className="toast" onClick={() => setToast(null)}>
          {toast.text} {toast.href && <a className="link" href={toast.href} target="_blank" rel="noreferrer">view tx ↗</a>}
        </div>
      )}
    </>
  );
}
