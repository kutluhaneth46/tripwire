import { DEMO, LINKS, REPO } from "@/lib/config";
import { GithubIcon, GlobeIcon, TelegramIcon, XIcon } from "./Icons";

export function Footer() {
  return (
    <footer className="ftr">
      <div className="ftr-in">
        <div>
          Developed by <b>KutluhanEth</b>
          <span className="dim"> · Tripwire for the Reactive Omni Buildathon · </span>
          <a className="link" href={DEMO} target="_blank" rel="noreferrer">demo video</a>
          <span className="dim"> · </span>
          <a className="link" href={REPO} target="_blank" rel="noreferrer">source</a>
        </div>
        <nav className="socials" aria-label="KutluhanEth links">
          <a href={LINKS.x} target="_blank" rel="noreferrer" aria-label="X" title="X @kutluhaneth"><XIcon /></a>
          <a href={LINKS.telegram} target="_blank" rel="noreferrer" aria-label="Telegram" title="Telegram @kutluhaneth"><TelegramIcon /></a>
          <a href={LINKS.github} target="_blank" rel="noreferrer" aria-label="GitHub" title="GitHub kutluhaneth46"><GithubIcon /></a>
          <a href={LINKS.site} target="_blank" rel="noreferrer" aria-label="Website" title="kutluhaneth.com"><GlobeIcon /></a>
        </nav>
      </div>
    </footer>
  );
}
