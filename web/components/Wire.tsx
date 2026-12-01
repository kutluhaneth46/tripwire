"use client";
import type { FeedEvent, LiveState } from "@/lib/types";
import { chainKeyById, type ChainKey } from "@/lib/config";
import { usd } from "@/lib/format";

const X = { base: 160, react: 550, unichain: 940 } as const;
const Y = 150;
const COLOR = { base: "#3d8bff", unichain: "#ff4fd8", react: "#8b5cff", armed: "#b8ff3d", alarm: "#ff3d4f" };

/** Which way the most recent event travelled, so the diagram can fire a pulse along that wire. */
function pulseFor(e: FeedEvent | undefined, nowMs: number): { from: "base" | "unichain" | "react"; to: "base" | "unichain" | "react"; color: string; id: string }[] {
  if (!e || nowMs / 1000 - e.ts > 7) return [];
  const k = e.args.chainId !== undefined ? chainKeyById(Number(e.args.chainId)) : null;
  switch (e.name) {
    case "PaymentSeen":
      return k ? [{ from: k, to: "react", color: COLOR[k], id: e.id }] : [];
    case "TripwireFired":
    case "FreezeSent":
      return [
        { from: "react", to: "base", color: COLOR.alarm, id: `${e.id}b` },
        { from: "react", to: "unichain", color: COLOR.alarm, id: `${e.id}u` },
      ];
    case "FreezeConfirmed":
    case "ReleaseConfirmed":
      return k ? [{ from: k, to: "react", color: e.name === "FreezeConfirmed" ? COLOR.alarm : COLOR.armed, id: e.id }] : [];
    case "RearmStarted":
    case "ReleaseSent":
      return [
        { from: "react", to: "base", color: COLOR.armed, id: `${e.id}b` },
        { from: "react", to: "unichain", color: COLOR.armed, id: `${e.id}u` },
      ];
    default:
      return [];
  }
}

function VaultNode({ k, s }: { k: ChainKey; s: LiveState }) {
  const v = s.vaults[k];
  const x = X[k];
  const c = COLOR[k];
  const frozen = v.frozen;
  return (
    <g>
      <rect x={x - 115} y={Y - 62} width="230" height="124" rx="18" fill="#0f121c" stroke={frozen ? COLOR.alarm : c} strokeWidth={frozen ? 2.5 : 1.5} />
      {frozen && <rect x={x - 115} y={Y - 62} width="230" height="124" rx="18" fill="url(#hatch)" opacity="0.6" />}
      <text x={x} y={Y - 30} textAnchor="middle" className="lbl">{k === "base" ? "Base Sepolia vault" : "Unichain Sepolia vault"}</text>
      <text x={x} y={Y + 2} textAnchor="middle" className="lbl" style={{ fontSize: 22 }}>{usd(v.balance)} tUSD</text>
      <text x={x} y={Y + 24} textAnchor="middle" className="sub">{v.seq} payments · cap {usd(v.cap)}</text>
      <text x={x} y={Y + 46} textAnchor="middle" className="state-txt" fill={frozen ? COLOR.alarm : COLOR.armed}>
        {frozen ? `■ FROZEN · INCIDENT ${v.incident}` : "● OPEN"}
      </text>
    </g>
  );
}

export function Wire({ s, nowMs }: { s: LiveState; nowMs: number }) {
  const tripped = s.tripwire.tripped;
  const pulses = s.events.slice(0, 3).flatMap((e) => pulseFor(e, nowMs));
  const lane = (from: number, to: number, y: number) => `M ${from} ${y} L ${to} ${y}`;
  const edge = (k: ChainKey) => ({ inner: k === "base" ? X.react - 95 : X.react + 95, outer: k === "base" ? X.base + 115 : X.unichain - 115 });
  const path = (a: keyof typeof X, b: keyof typeof X) => {
    if (a === "react") {
      const e = edge(b as ChainKey);
      return lane(e.inner, e.outer, Y + 14);
    }
    const e = edge(a as ChainKey);
    return lane(e.outer, e.inner, Y - 14);
  };
  return (
    <div className="panel wire">
      <svg viewBox="0 0 1100 300" role="img" aria-label="Live wire diagram of the guarded vaults and the reactive contract">
        <defs>
          <pattern id="hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="12" fill="rgba(255,61,79,0.18)" />
          </pattern>
          <radialGradient id="core">
            <stop offset="0" stopColor={tripped ? "#ff3d4f" : "#8b5cff"} stopOpacity="0.55" />
            <stop offset="1" stopColor={tripped ? "#ff3d4f" : "#8b5cff"} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* events travel up the top lane into Reactive, callbacks travel out on the bottom lane */}
        {(["base", "unichain"] as const).map((k) => {
          const inner = k === "base" ? X.react - 95 : X.react + 95;
          const outer = k === "base" ? X.base + 115 : X.unichain - 115;
          const up = lane(outer, inner, Y - 14);
          const down = lane(inner, outer, Y + 14);
          return (
            <g key={k}>
              <path d={up} stroke={COLOR[k]} strokeOpacity="0.35" strokeWidth="2" />
              <path d={up} stroke={COLOR[k]} strokeWidth="2" className="flow" fill="none" />
              <path d={down} stroke={tripped ? COLOR.alarm : COLOR.armed} strokeOpacity="0.3" strokeWidth="2" />
              <path d={down} stroke={tripped ? COLOR.alarm : COLOR.armed} strokeWidth="2" className={`flow ${tripped ? "alarm" : ""}`} fill="none" />
              <text x={(inner + outer) / 2} y={Y - 26} textAnchor="middle" className="sub">events</text>
              <text x={(inner + outer) / 2} y={Y + 36} textAnchor="middle" className="sub">callbacks</text>
            </g>
          );
        })}

        {pulses.map((p) => {
          const d = path(p.from, p.to);
          return (
            <circle key={p.id} r="7" fill={p.color} style={{ filter: `drop-shadow(0 0 8px ${p.color})` }}>
              <animateMotion dur="1.1s" repeatCount="3" path={d} />
            </circle>
          );
        })}

        <VaultNode k="base" s={s} />
        <VaultNode k="unichain" s={s} />

        <g>
          <circle cx={X.react} cy={Y} r="110" fill="url(#core)" />
          {tripped && <circle cx={X.react} cy={Y} r="46" fill="none" stroke={COLOR.alarm} strokeWidth="2" className="ring" />}
          <circle cx={X.react} cy={Y} r="95" fill="#0f121c" stroke={tripped ? COLOR.alarm : COLOR.react} strokeWidth="2.5" />
          <text x={X.react} y={Y - 40} textAnchor="middle" className="sub">REACTIVE LASNA</text>
          <text x={X.react} y={Y - 14} textAnchor="middle" className="lbl">Tripwire</text>
          <text x={X.react} y={Y + 16} textAnchor="middle" className="lbl" style={{ fontSize: 24, fill: tripped ? COLOR.alarm : COLOR.armed }}>
            {tripped ? "TRIPPED" : "ARMED"}
          </text>
          <text x={X.react} y={Y + 40} textAnchor="middle" className="sub">
            {usd(s.tripwire.windowSpent)} / {usd(s.tripwire.rules.budget)} this hour
          </text>
          <text x={X.react} y={Y + 58} textAnchor="middle" className="sub">{s.tripwire.paymentsSeen} payments watched</text>
        </g>
      </svg>
    </div>
  );
}
