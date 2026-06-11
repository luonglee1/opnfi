"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useDisconnect, useChainId } from "wagmi";
import { shortAddr } from "@/lib/format";

const NAV_LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/split", label: "Deposit & Split" },
  { href: "/trade", label: "Trade PT" },
  { href: "/liquidity", label: "Liquidity" },
];

const KNOWN_CHAINS: Record<number, string> = {
  984: "OPN Testnet",
  31337: "Hardhat",
};

export function Navbar() {
  const pathname = usePathname();
  const chainId = useChainId();
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();

  const chainName = KNOWN_CHAINS[chainId];
  const wrongNet = isConnected && !chainName;

  return (
    <div className="navbar-wrap">
      <nav className="nav">
        <Link href="/" className="nav-brand">
          <span className="logo">◎</span>
          <span>OPNfi</span>
        </Link>

        {NAV_LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className={`nav-link${pathname === l.href ? " active" : ""}`}
          >
            {l.label}
          </Link>
        ))}

        <span className="nav-spacer" />

        {isConnected && (
          <span className={`net-badge${wrongNet ? " wrong" : ""}`}>
            <span className="dot" />
            {chainName ?? `Chain ${chainId}`}
          </span>
        )}

        {isConnected ? (
          <button className="btn-ghost" onClick={() => disconnect()}>
            {shortAddr(address)}
          </button>
        ) : (
          <button
            className="btn-wallet"
            onClick={() => connect({ connector: connectors[0] })}
          >
            Connect Wallet
          </button>
        )}
      </nav>
    </div>
  );
}
