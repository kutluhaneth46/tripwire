"use client";
import { useEffect } from "react";
import { useLive } from "@/lib/useLive";
import { CHAINS, CHAIN_KEYS, DEPLOYMENT, REASONS, chainAddr, lasnaAddr } from "@/lib/config";
import { ago, short, usd } from "@/lib/format";
import { Wire } from "./Wire";
import { Feed } from "./Feed";

function pct(a: string | number, b: string | number) {
  const x = Number(a), y = Number(b);
  return y === 0 ? 0 : Math.min(100, (x / y) * 100);
}

export function Live() {
  const { state: s, error, now } = useLive(2000);

  useEffect(() => {
    document.body.classList.toggle("tripped", !!s?.tripwire.tripped);
  }, [s?.tripwire.tripped]);

  if (!s) {
    return <div className="notice">{error ? `Reading the chains failed: ${error}. Retrying…` : "Reading Reactive Lasna, Base Sepolia and Unichain Sepolia…"}</div>;
  }
  const t = s.tripwire;
  const last = s.incidents[0];
  const budgetPct = pct(t.windowSpent, t.rules.budget);
  const burstPct = pct(t.burstCount, t.rules.burstMax + 1);

  return (
    <>
      <section className="hero">
        <div className="lede">
          <span className="tag react">Reactive Omni · Set It and Forget It</span>
          <h1>
            One kill switch for my agent wallets <em>on every chain</em>.
          </h1>
          <p>
            My payment agent spends from vaults on Base and Unichain. Each vault only knows its own chain. Tripwire is a reactive
            contract on Reactive Network that watches all of them at once, keeps the rules no single chain can check, and freezes
            every vault within seconds when one breaks.
          </p>
          <div className="row wrap">
            <span className="tag">budget across chains</span>
            <span className="tag">bursts across chains</span>
            <span className="tag">same invoice on two chains</span>
            <span className="tag">one shared allowlist</span>
            <span className="tag">panic from any chain</span>
          </div>
        </div>
        <div className={`status ${t.tripped ? "tripped" : ""}`}>
          <div className="row between">
            <span className={`tag ${t.tripped ? "alarm" : "armed"}`}>
              <span className={`dot ${t.tripped ? "blink" : ""}`} /> live · Lasna block {s.head.toLocaleString()}
            </span>
            {error && <span className="tag">stale: retrying</span>}
          </div>
          <div className="state">{t.tripped ? "TRIPPED" : "ARMED"}</div>
          <p>
            {t.tripped
              ? `Incident ${t.incident}: ${REASONS[t.tripReason]?.blurb ?? ""} Every vault is frozen until I rearm from any chain.`
              : last
                ? `Watching every payment. Last incident #${last.incident} (${REASONS[last.reason]?.label}) was ${ago(last.fireTs, now)} and was contained on every chain.`
                : "Watching every payment on every chain."}
          </p>
          <div className="kpis">
            <div className="kpi"><b>{t.paymentsSeen}</b><span>payments watched</span></div>
            <div className="kpi"><b>{t.incident}</b><span>incidents</span></div>
            <div className="kpi">
              <b>{last?.originTs && last.freezes.unichain?.confirmTs && last.freezes.base?.confirmTs
                ? `${Math.max(last.freezes.base.confirmTs, last.freezes.unichain.confirmTs) - last.originTs}s`
                : "n/a"}</b>
              <span>last full loop</span>
            </div>
          </div>
        </div>
      </section>

      <Wire s={s} nowMs={now} />

      <section className="grid g3" style={{ marginBottom: 18 }}>
        {CHAIN_KEYS.map((k) => {
          const v = s.vaults[k];
          return (
            <div key={k} className={`panel vault ${v.frozen ? "frozen" : ""}`}>
              <h3 style={{ color: CHAINS[k].color }}>{CHAINS[k].name} vault</h3>
              <div className="amount">{usd(v.balance)} <span className="muted" style={{ fontSize: 16 }}>tUSD</span></div>
              <dl>
                <dt>State</dt><dd style={{ color: v.frozen ? "var(--alarm)" : "var(--armed)" }}>{v.frozen ? `frozen, incident ${v.incident}` : "open"}</dd>
                <dt>Payments</dt><dd>{v.seq}</dd>
                <dt>Paid total</dt><dd>{usd(v.totalPaid)}</dd>
                <dt>Local cap</dt><dd>{usd(v.cap)} per payment</dd>
                <dt>Contract</dt><dd><a className="link" href={chainAddr(k, v.address)} target="_blank" rel="noreferrer">{short(v.address, 4)}</a></dd>
              </dl>
            </div>
          );
        })}
        <div className="panel">
          <h3>Rules only Reactive can see</h3>
          <div className="rule">
            <div className="row between"><span className="name">Budget across chains</span><span className="mono">{usd(t.windowSpent)} / {usd(t.rules.budget)}</span></div>
            <div className={`meter ${budgetPct > 99 ? "over" : budgetPct > 70 ? "warn" : ""}`}><i style={{ width: `${budgetPct}%` }} /></div>
            <div className="dim" style={{ fontSize: 12 }}>rolling {t.rules.window / 60} minutes, both chains together</div>
          </div>
          <div className="rule">
            <div className="row between"><span className="name">Burst across chains</span><span className="mono">{t.burstCount} / {t.rules.burstMax}</span></div>
            <div className={`meter ${burstPct > 99 ? "over" : burstPct > 70 ? "warn" : ""}`}><i style={{ width: `${burstPct}%` }} /></div>
            <div className="dim" style={{ fontSize: 12 }}>payments in the last {t.rules.burstWindow} seconds</div>
          </div>
          <div className="rule row between"><span className="name">Same invoice on two chains</span><span className={`tag ${t.rules.doublePayOn ? "armed" : ""}`}>{t.rules.doublePayOn ? "on" : "off"}</span></div>
          <div className="rule row between"><span className="name">Shared payee allowlist</span><span className={`tag ${t.rules.allowlistOn ? "armed" : ""}`}>{t.rules.allowlistOn ? `${t.allowlist.length} payees` : "off"}</span></div>
          <div className="rule row between"><span className="name">Panic from any chain</span><span className="tag armed">on</span></div>
        </div>
      </section>

      <section className="grid g2">
        <div className="panel">
          <div className="row between"><h3>Live feed from the reactive contract</h3><a className="link mono" href={lasnaAddr(DEPLOYMENT.tripwire.address)} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>{short(DEPLOYMENT.tripwire.address, 4)} on Lasna</a></div>
          <Feed events={s.events} now={now} />
        </div>
        <div className="panel">
          <h3>Latest incidents</h3>
          {s.incidents.length === 0 && <p className="muted">No incidents yet.</p>}
          <table className="table">
            <thead><tr><th>#</th><th>Reason</th><th>From</th><th style={{ textAlign: "right" }}>Base frozen</th><th style={{ textAlign: "right" }}>Unichain frozen</th></tr></thead>
            <tbody>
              {s.incidents.slice(0, 10).map((i) => (
                <tr key={i.incident}>
                  <td className="mono">{i.incident}</td>
                  <td>{REASONS[i.reason]?.label}</td>
                  <td>{i.originChain ? CHAINS[i.originChain].short : "Lasna"}</td>
                  {CHAIN_KEYS.map((k) => {
                    const f = i.freezes[k];
                    const v = f?.confirmTs && i.originTs ? `${f.confirmTs - i.originTs}s` : f?.confirmTx ? "yes" : "…";
                    return <td key={k} className="num">{v}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="dim" style={{ fontSize: 12 }}>Seconds from the origin block to the freeze callback block, read from each chain. Full breakdown on the incidents page.</p>
        </div>
      </section>
    </>
  );
}
