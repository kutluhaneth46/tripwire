"use client";
import { useEffect, useState } from "react";
import { useLive } from "@/lib/useLive";
import { CHAINS, CHAIN_KEYS, REASONS, chainTx, lasnaTx, type ChainKey } from "@/lib/config";
import { clock, short } from "@/lib/format";
import type { Incident } from "@/lib/types";

interface Run {
  id: string;
  scenario: string;
  startedAt: string;
  steps: { label: string; chain: string; tx: string; url: string }[];
  loop?: {
    originChain: ChainKey;
    originTx: string;
    sentAt: number;
    includedAt: number;
    originBlockTs: number;
    incident: number;
    reason: number;
    reactiveTx: string;
    firedSeenAt: number;
    firedBlockTs: number;
    freezes: Record<ChainKey, { seenAt: number; callbackTx: string | null; blockTs: number | null }>;
  };
  release?: { includedAt: number; releasedAt: Record<ChainKey, number> };
  observe?: { includedAt: number; seenAt: number; originBlockTs: number; seenBlockTs: number };
}

function Hop({ k, t, title, href, color }: { k: string; t: string; title: string; href?: string; color?: string }) {
  return (
    <div className="hop">
      <div className="k">{k}</div>
      <div className="t" style={{ color }}>{t}</div>
      <div className="muted" style={{ fontSize: 13 }}>{title}</div>
      {href && <a className="link" href={href} target="_blank" rel="noreferrer">view tx ↗</a>}
    </div>
  );
}

function IncidentCard({ i }: { i: Incident }) {
  const rel = (ts?: number | null) => (ts && i.originTs ? (ts - i.originTs <= 0 ? "same second" : `+${ts - i.originTs}s`) : ts ? clock(ts) : "…");
  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <div className="row between wrap">
        <div className="row wrap">
          <span className="tag alarm">INCIDENT {i.incident}</span>
          <b>{REASONS[i.reason]?.label}</b>
          <span className="muted">{REASONS[i.reason]?.blurb}</span>
        </div>
        <span className="dim mono" style={{ fontSize: 12 }}>{clock(i.fireTs)}</span>
      </div>
      <div className="loop">
        <Hop
          k={`1 · origin on ${i.originChain ? CHAINS[i.originChain].short : "Lasna"}`}
          t={i.originTs ? "0s" : "n/a"}
          title={i.reason === 1 ? "Owner pressed panic" : i.reason === 6 ? "Owner fired on Lasna" : "The payment that broke a rule"}
          href={i.originChain && BigInt(i.originTx) !== 0n ? chainTx(i.originChain, i.originTx) : undefined}
          color={i.originChain ? CHAINS[i.originChain].color : undefined}
        />
        <Hop k="2 · reactive fire on Lasna" t={rel(i.fireTs)} title="react() decided and requested freeze callbacks" href={lasnaTx(i.fireTx)} color="var(--react)" />
        {CHAIN_KEYS.map((k, n) => {
          const f = i.freezes[k];
          return (
            <Hop
              key={k}
              k={`${n + 3} · ${CHAINS[k].short} frozen`}
              t={rel(f?.confirmTs)}
              title={f?.elapsed !== undefined ? `ack recorded on Lasna ${f.elapsed}s after the fire` : "waiting for the callback"}
              href={f?.confirmTx ? chainTx(k, f.confirmTx) : undefined}
              color="var(--alarm)"
            />
          );
        })}
      </div>
      {i.rearm && (
        <p className="muted" style={{ margin: "12px 0 0", fontSize: 13 }}>
          Rearmed by the owner from {i.rearm.chain ? CHAINS[i.rearm.chain].short : "Lasna"} at {clock(i.rearm.ts)} ·{" "}
          <a className="link" href={lasnaTx(i.rearm.tx)} target="_blank" rel="noreferrer">reactive tx</a>
          {CHAIN_KEYS.map((k) => i.released[k] && (
            <span key={k}> · <a className="link" href={chainTx(k, i.released[k]!.tx)} target="_blank" rel="noreferrer">{CHAINS[k].short} reopened</a></span>
          ))}
        </p>
      )}
    </div>
  );
}

const ms = (v: number) => `${(v / 1000).toFixed(2)}s`;

export function Incidents() {
  const { state: s, error } = useLive(3000);
  const [runs, setRuns] = useState<Run[]>([]);
  useEffect(() => {
    fetch("/runs.json").then((r) => (r.ok ? r.json() : [])).then(setRuns).catch(() => setRuns([]));
  }, []);
  const loops = runs.filter((r) => r.loop);
  const stat = (f: (r: Run) => number) => {
    const v = loops.map(f).filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
    if (!v.length) return null;
    return { med: v[Math.floor(v.length / 2)], min: v[0], max: v[v.length - 1], n: v.length };
  };
  const toFire = stat((r) => r.loop!.firedSeenAt - r.loop!.sentAt);
  const toFar = stat((r) => {
    const far = CHAIN_KEYS.filter((k) => k !== r.loop!.originChain);
    return Math.max(...far.map((k) => r.loop!.freezes[k].seenAt)) - r.loop!.sentAt;
  });
  const toAll = stat((r) => Math.max(...CHAIN_KEYS.map((k) => r.loop!.freezes[k].seenAt)) - r.loop!.sentAt);

  return (
    <>
      <div className="lede" style={{ marginBottom: 20 }}>
        <h1 style={{ fontSize: 34 }}>Incidents and the full loop</h1>
        <p>Every incident is one loop: an origin transaction on one chain, a reactive transaction on Lasna, and a freeze callback landing on every guarded chain. Times below come from the chains themselves.</p>
      </div>

      <section className="panel" style={{ marginBottom: 22 }}>
        <h3>Measured with a wall clock</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          My scenario runner sends the bad transaction, then polls every chain (150 to 250 ms) and records when each step is first visible through public RPCs. Every number starts at the moment the transaction is sent, so it includes the origin chain picking it up. Block timestamps only have one second resolution, so this is the finer, end to end view of the same loops. Lasna is read through getLogs, which public RPCs serve a little later than plain contract reads, so the fired column can trail the freezes it caused.
        </p>
        <div className="grid g3">
          {[["sent → tripwire fired on Lasna", toFire], ["sent → the other chain frozen", toFar], ["sent → every chain frozen", toAll]].map(([label, st]) => {
            const x = st as ReturnType<typeof stat>;
            return (
              <div key={label as string} className="kpi">
                <span>{label as string}</span>
                <b style={{ fontSize: 28 }}>{x ? ms(x.med) : "n/a"}</b>
                <span className="dim">{x ? `median of ${x.n} runs · min ${ms(x.min)} · max ${ms(x.max)}` : "no runs yet"}</span>
              </div>
            );
          })}
        </div>
        {loops.length > 0 && (
          <table className="table" style={{ marginTop: 16 }}>
            <thead>
              <tr><th>Run</th><th>Scenario</th><th style={{ textAlign: "right" }}>Fired</th><th style={{ textAlign: "right" }}>Base frozen</th><th style={{ textAlign: "right" }}>Unichain frozen</th><th>Proof</th></tr>
            </thead>
            <tbody>
              {loops.slice(0, 20).map((r) => (
                <tr key={r.id}>
                  <td className="mono dim">{r.startedAt.slice(5, 16).replace("T", " ")} UTC</td>
                  <td>{r.scenario} <span className="dim">(from {CHAINS[r.loop!.originChain].short})</span></td>
                  <td className="num">{ms(r.loop!.firedSeenAt - r.loop!.sentAt)}</td>
                  {CHAIN_KEYS.map((k) => (
                    <td key={k} className="num">{ms(r.loop!.freezes[k].seenAt - r.loop!.sentAt)}</td>
                  ))}
                  <td className="mono" style={{ fontSize: 12 }}>
                    <a className="link" href={chainTx(r.loop!.originChain, r.loop!.originTx)} target="_blank" rel="noreferrer">origin</a>{" "}
                    <a className="link" href={lasnaTx(r.loop!.reactiveTx)} target="_blank" rel="noreferrer">reactive</a>{" "}
                    {CHAIN_KEYS.map((k) => r.loop!.freezes[k].callbackTx && (
                      <a key={k} className="link" href={chainTx(k, r.loop!.freezes[k].callbackTx!)} target="_blank" rel="noreferrer" style={{ marginRight: 6 }}>{CHAINS[k].short.toLowerCase()}</a>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <h2 style={{ fontSize: 18, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--muted)" }}>Every incident on chain</h2>
      {!s && <div className="notice">{error ?? "Loading incidents…"}</div>}
      {s?.incidents.length === 0 && <div className="notice">No incidents yet.</div>}
      {s?.incidents.map((i) => <IncidentCard key={i.incident} i={i} />)}
      {s && <p className="dim" style={{ fontSize: 12 }}>Showing the latest {s.incidents.length} incidents. Short hashes: {short(s.tripwire.address, 4)} is the reactive contract.</p>}
    </>
  );
}
