"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "./Logo";

const NAV = [
  { href: "/", label: "Live" },
  { href: "/incidents", label: "Incidents & latency" },
  { href: "/control", label: "Owner console" },
  { href: "/docs", label: "How it works" },
];

export function Header() {
  const path = usePathname();
  return (
    <header className="hdr">
      <div className="hdr-in">
        <Link href="/" className="brand">
          <Logo />
          <span>
            Tripwire <small>on Reactive Omni</small>
          </span>
        </Link>
        <nav className="nav">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={path === n.href ? "on" : ""}>
              {n.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
