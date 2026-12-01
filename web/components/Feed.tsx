"use client";
import type { FeedEvent } from "@/lib/types";
import { CHAINS, KNOWN, REASONS, chainKeyById, chainTx, lasnaTx } from "@/lib/config";
import { ago, short, uintToHex, usd } from "@/lib/format";

function chainTag(id: string | number | boolean | undefined) {
  const k = id !== undefined ? chainKeyById(Number(id)) : null;
  if (!k) return <span className="tag react">Lasna</span>;
  return <span className={`tag ${k === "base" ? "base" : "uni"}`}>{CHAINS[k].short}</span>;
}

function payee(a: string) {
  const name = KNOWN[a.toLowerCase()];
  return name ? <b>{name === "api" ? "model API" : name}</b> : <code>{short(a, 4)}</code>;
}

function describe(e: FeedEvent) {
  const a = e.args;
  switch (e.name) {
    case "PaymentSeen":
      return (
        <>
          {chainTag(a.chainId)} paid <b>{usd(String(a.amount))} tUSD</b> to {payee(String(a.to))}
          <div className="dim mono">window {usd(String(a.windowSpent))} · burst {String(a.burstCount)}</div>
        </>
      );
    case "TripwireFired":
      return (
        <>
          <span className="tag alarm">TRIPPED #{String(a.incident)}</span> <b>{REASONS[Number(a.reason)]?.label}</b> {chainTag(a.chainId)}
          <div className="muted">{REASONS[Number(a.reason)]?.blurb}</div>
        </>
      );
    case "FreezeSent":
      return <>Freeze callback sent to {chainTag(a.chainId)}</>;
    case "FreezeConfirmed":
      return (
        <>
          {chainTag(a.chainId)} confirmed <b>frozen</b> for incident {String(a.incident)}
          <span className="dim"> · {String(a.elapsed)}s after the fire</span>
        </>
      );
    case "RearmStarted":
      return <><span className="tag armed">REARM</span> owner rearmed from {chainTag(a.chainId)}</>;
    case "ReleaseSent":
      return <>Release callback sent to {chainTag(a.chainId)}</>;
    case "ReleaseConfirmed":
      return <>{chainTag(a.chainId)} reopened</>;
    case "VaultAdded":
      return <>Guarding a new vault on {chainTag(a.chainId)}</>;
    case "PayeeAllowed":
      return <>Allowlist: {payee(String(a.payee))} {a.allowed ? "added" : "removed"}</>;
    case "RulesChanged":
      return <>Rules set: budget {usd(String(a.budget))} per {Number(a.window) / 60} min, burst {String(a.burstMax)} per {String(a.burstWindow)}s</>;
    default:
      return <>{e.name}</>;
  }
}

function originLink(e: FeedEvent) {
  const k = e.args.chainId !== undefined ? chainKeyById(Number(e.args.chainId)) : null;
  const raw = e.args.originTx ?? e.args.confirmTx;
  if (!k || raw === undefined || BigInt(String(raw)) === 0n) return null;
  const h = uintToHex(String(raw));
  return (
    <a className="link" href={chainTx(k, h)} target="_blank" rel="noreferrer" title={`${CHAINS[k].name} transaction`}>
      {CHAINS[k].short.toLowerCase()} tx
    </a>
  );
}

export function Feed({ events, now, limit = 40 }: { events: FeedEvent[]; now: number; limit?: number }) {
  return (
    <ul className="feed">
      {events.slice(0, limit).map((e) => (
        <li key={e.id} className={e.name === "TripwireFired" ? "fire" : ""}>
          <span className="when">{ago(e.ts, now)}</span>
          <div>{describe(e)}</div>
          <div className="links">
            {originLink(e)}
            <a className="link" href={lasnaTx(e.tx)} target="_blank" rel="noreferrer" title="Reactive transaction on Lasna">
              reactive tx
            </a>
          </div>
        </li>
      ))}
      {events.length === 0 && <li><span /><span className="muted">No events yet.</span><span /></li>}
    </ul>
  );
}
