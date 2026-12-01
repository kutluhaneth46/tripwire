import { CHAINS, CHAIN_KEYS, DEMO, DEPLOYMENT, REPO, chainAddr, lasnaAddr } from "@/lib/config";

export const metadata = { title: "How it works · Tripwire" };

export default function Docs() {
  const r = DEPLOYMENT.rules;
  return (
    <article className="doc">
      <span className="tag react">How it works</span>
      <h1>Tripwire, explained</h1>
      <p>
        I run payment agents. They pay hosting, model APIs and contractors from small vaults on more than one chain. A vault can
        cap a single payment, but it cannot see what the same agent is doing on the other chain. A leaked agent key, a prompt
        injection or a looping agent can stay under every local cap and still drain the fleet one chain at a time.
      </p>
      <p>
        Tripwire is the piece that sees everything. It is a reactive contract on Reactive Network. It subscribes to every vault
        on every chain, keeps the state that spans chains, and when a rule breaks it sends callbacks that freeze every vault. I
        set it once and leave it running.
      </p>
      <p>
        A <a className="link" href={DEMO} target="_blank" rel="noreferrer">demo video</a> walks through a live leaked key on testnet, the freeze on both chains, and the owner console.
      </p>

      <h2>The loop</h2>
      <pre>{`Base Sepolia vault           Reactive Lasna                Unichain Sepolia vault
  pay() emits Payment  ───▶  Tripwire.react()               
                             updates budget, burst, refs
                             rule broken? fire incident N
                             requestCallback x2  ───────▶  trip(N)  frozen, funds to safe
  trip(N)  frozen  ◀───────                                emits Frozen(N)
  emits Frozen(N)  ───────▶  FreezeConfirmed(base)  ◀────  FreezeConfirmed(unichain)`}</pre>
      <p>
        Every hop is a real transaction: the origin payment, the reactive transaction on Lasna that fires, a callback on each
        destination chain, and the acknowledgement that Reactive records when each vault confirms it is frozen.
      </p>

      <h2>Rules</h2>
      <table>
        <tbody>
          <tr><th>Budget across chains</th><td>Total spend over every chain in a rolling {r.window / 60} minute window above {Number(r.budget) / 1e6} tUSD. Kept in 12 time buckets, so the check is cheap and exact over at least the last {(r.window * 11) / 12 / 60} minutes.</td></tr>
          <tr><th>Burst across chains</th><td>More than {r.burstMax} payments in {r.burstWindow} seconds over all chains, for an agent stuck in a loop.</td></tr>
          <tr><th>Same invoice on two chains</th><td>An invoice reference already paid on another chain. Each vault blocks a repeat on its own chain; only Reactive sees the repeat elsewhere.</td></tr>
          <tr><th>Shared allowlist</th><td>A payee outside the one list kept on Reactive. I update it once for every chain.</td></tr>
          <tr><th>Panic anywhere</th><td>The owner presses panic on any vault. That vault freezes at once and Reactive freezes the rest.</td></tr>
        </tbody>
      </table>

      <h2>Safety</h2>
      <ul>
        <li>Callbacks are accepted only from the official callback proxy of each chain and only when the injected sender is my Tripwire contract. Both checks are tested.</li>
        <li>Freeze and release are idempotent and keyed by incident number, so a late or repeated callback can never reopen a vault for the wrong incident.</li>
        <li>On a trip each vault can move its whole balance to a safe address I control.</li>
        <li>The owner can always withdraw and can release a vault locally, so a stalled network never locks funds.</li>
        <li>Rule checks never revert inside react(), since a revert would still be billed and would hide the event.</li>
      </ul>

      <h2>Deployed contracts</h2>
      <table>
        <tbody>
          <tr><th>Tripwire on Reactive Lasna</th><td><a className="link" href={lasnaAddr(DEPLOYMENT.tripwire.address)}>{DEPLOYMENT.tripwire.address}</a></td></tr>
          {CHAIN_KEYS.map((k) => (
            <tr key={k}><th>Vault on {CHAINS[k].name}</th><td><a className="link" href={chainAddr(k, DEPLOYMENT.vaults[k].vault)}>{DEPLOYMENT.vaults[k].vault}</a></td></tr>
          ))}
          {CHAIN_KEYS.map((k) => (
            <tr key={`${k}t`}><th>Test dollar on {CHAINS[k].name}</th><td><a className="link" href={chainAddr(k, DEPLOYMENT.vaults[k].token)}>{DEPLOYMENT.vaults[k].token}</a></td></tr>
          ))}
        </tbody>
      </table>

      <h2>Run it yourself</h2>
      <pre>{`git clone --recursive ${REPO}
cd tripwire/contracts && forge test
cd ../agent && npm i && npm run abi
node src/deploy.ts            # needs Base Sepolia and Unichain Sepolia ETH
node src/scenario.ts all      # normal day, leaked key, double pay, budget, burst, panic`}</pre>
      <p>
        No funds? The repository includes a local simulator of Reactive Network on three local nodes, so the whole loop runs on a
        laptop. Details are in the <a className="link" href={REPO}>README</a>.
      </p>
    </article>
  );
}
