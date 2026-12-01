import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import "./globals.css";

const display = Space_Grotesk({ subsets: ["latin"], variable: "--font-display", weight: ["400", "500", "600", "700"] });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", weight: ["400", "600", "700"] });

export const metadata: Metadata = {
  title: "Tripwire: one kill switch for agent wallets on every chain",
  description:
    "A reactive contract on Reactive Network watches an agent's vaults on Base and Unichain and freezes all of them in seconds when spending breaks a rule only a cross chain view can see.",
  metadataBase: new URL("https://tripwire.kutluhaneth.com"),
  openGraph: {
    title: "Tripwire",
    description: "One kill switch for agent wallets on every chain, built on Reactive Omni.",
    url: "https://tripwire.kutluhaneth.com",
    images: ["/og.png"],
  },
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${mono.variable}`}>
      <body>
        <Header />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}
