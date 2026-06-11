"use client";

import { useAccount, useChainId } from "wagmi";
import { useReadContracts } from "wagmi";
import { useAddresses } from "@/hooks/useAddresses";
import {
  SYTokenABI,
  YieldTokenizationABI,
  PtAmmV2ABI,
  ERC20ABI,
} from "@/config/abis";
import { fmt, bpsToPct, countdown } from "@/lib/format";
import Link from "next/link";

const ONE = 10n ** 18n;

export default function DashboardPage() {
  const { address, isConnected } = useAccount();
  const addrs = useAddresses();

  const enabled = !!addrs && !!address;

  const { data } = useReadContracts({
    contracts: addrs
      ? [
          { address: addrs.SY, abi: SYTokenABI, functionName: "exchangeRate" },
          { address: addrs.SY, abi: SYTokenABI, functionName: "aprBps" },
          { address: addrs.SY, abi: SYTokenABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "maturity" },
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "matured" },
          { address: addrs.PT, abi: ERC20ABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.YT, abi: ERC20ABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.tUSD, abi: ERC20ABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "reservePt" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "reserveSy" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "feeBps" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "amp" },
        ]
      : [],
    query: { enabled, refetchInterval: 8000 },
  });

  const exchangeRate = data?.[0]?.result as bigint | undefined;
  const aprBps       = data?.[1]?.result as bigint | undefined;
  const syBal        = data?.[2]?.result as bigint | undefined;
  const maturity     = data?.[3]?.result as bigint | undefined;
  const matured      = data?.[4]?.result as boolean | undefined;
  const ptBal        = data?.[5]?.result as bigint | undefined;
  const ytBal        = data?.[6]?.result as bigint | undefined;
  const tusdBal      = data?.[7]?.result as bigint | undefined;
  const reservePt    = data?.[8]?.result as bigint | undefined;
  const reserveSy    = data?.[9]?.result as bigint | undefined;
  const feeBps       = data?.[10]?.result as bigint | undefined;
  const amp          = data?.[11]?.result as bigint | undefined;

  const ptPrice =
    reservePt && reserveSy && reservePt > 0n
      ? (reserveSy * ONE) / reservePt
      : undefined;

  const impliedRateBps =
    ptPrice && ptPrice < ONE && ptPrice > 0n
      ? ((ONE - ptPrice) * 10_000n) / ptPrice
      : undefined;

  const tvl = reservePt && reserveSy ? reservePt + reserveSy : undefined;

  return (
    <div>
      {/* Hero */}
      <div className="hero">
        <span className="eyebrow">● Live on OPN Testnet</span>
        <h1>
          Fixed-rate yield, <span className="grad">unlocked</span> on OPN Chain
        </h1>
        <p>
          Split any yield-bearing position into a fixed-rate Principal Token and
          a tradable Yield Token. Lock a rate, speculate on yield, or provide
          liquidity to the PT/SY pool.
        </p>
      </div>

      {!isConnected && (
        <div className="alert alert-info">
          🔌 Connect your wallet to see balances and start trading.
        </div>
      )}

      {/* Protocol stats */}
      <div className="section-title">Protocol</div>
      <div className="grid grid-3">
        <div className="panel stat-card">
          <div className="stat-label">Fixed Rate (implied)</div>
          <div className="stat-value gradient">{bpsToPct(impliedRateBps)}</div>
          <div className="stat-sub">locked in by buying PT today</div>
        </div>
        <div className="panel stat-card">
          <div className="stat-label">Yield Source APR</div>
          <div className="stat-value">{bpsToPct(aprBps)}</div>
          <div className="stat-sub">underlying SY accrual</div>
        </div>
        <div className="panel stat-card">
          <div className="stat-label">Maturity</div>
          <div className="stat-value" style={{ fontSize: 21 }}>
            {matured ? (
              <span style={{ color: "var(--accent-2)" }}>Matured ✓</span>
            ) : (
              countdown(maturity)
            )}
          </div>
          <div className="stat-sub">
            {maturity
              ? new Date(Number(maturity) * 1000).toLocaleDateString()
              : "—"}
          </div>
        </div>
      </div>

      <div className="spacer" />

      <div className="grid grid-3">
        <div className="panel stat-card">
          <div className="stat-label">PT Spot Price</div>
          <div className="stat-value">{fmt(ptPrice, 4)}</div>
          <div className="stat-sub">SY per PT · AMM V2</div>
        </div>
        <div className="panel stat-card">
          <div className="stat-label">Pool TVL</div>
          <div className="stat-value">{fmt(tvl, 2)}</div>
          <div className="stat-sub">PT + SY reserves</div>
        </div>
        <div className="panel stat-card">
          <div className="stat-label">Swap Fee · Amp</div>
          <div className="stat-value">
            {feeBps !== undefined ? `${Number(feeBps) / 100}%` : "—"}
          </div>
          <div className="stat-sub">
            StableSwap amp: {amp !== undefined ? amp.toString() : "—"}
          </div>
        </div>
      </div>

      {/* User balances */}
      {isConnected && (
        <>
          <div className="section-title">Your Balances</div>
          <div className="panel">
            <div className="row">
              <span className="row-token">
                <span className="token-chip chip-tusd">$</span>
                <span className="muted">tUSD</span>
              </span>
              <span className="hl">{fmt(tusdBal)}</span>
            </div>
            <div className="row">
              <span className="row-token">
                <span className="token-chip chip-sy">SY</span>
                <span className="muted">Standardized Yield</span>
              </span>
              <span className="hl">{fmt(syBal)}</span>
            </div>
            <div className="row">
              <span className="row-token">
                <span className="token-chip chip-pt">PT</span>
                <span className="muted">Principal Token</span>
              </span>
              <span className="hl">{fmt(ptBal)}</span>
            </div>
            <div className="row">
              <span className="row-token">
                <span className="token-chip chip-yt">YT</span>
                <span className="muted">Yield Token</span>
              </span>
              <span className="hl">{fmt(ytBal)}</span>
            </div>
          </div>
        </>
      )}

      {/* Quick actions */}
      <div className="section-title">Get Started</div>
      <div className="grid grid-2">
        <Link href="/split" className="panel card-link">
          <div className="card-title">
            <span className="card-icon">⚡</span> Deposit & Split
          </div>
          <div style={{ color: "var(--muted)", fontSize: 13.5 }}>
            Wrap tUSD into SY, then split into PT + YT in a single transaction.
          </div>
        </Link>
        <Link href="/trade" className="panel card-link">
          <div className="card-title">
            <span className="card-icon">📈</span> Trade PT
          </div>
          <div style={{ color: "var(--muted)", fontSize: 13.5 }}>
            Buy PT below par to lock a fixed rate, or sell PT to exit early.
          </div>
        </Link>
        <Link href="/liquidity" className="panel card-link">
          <div className="card-title">
            <span className="card-icon">💧</span> Provide Liquidity
          </div>
          <div style={{ color: "var(--muted)", fontSize: 13.5 }}>
            Add PT + SY to the StableSwap pool and earn a share of swap fees.
          </div>
        </Link>
        <Link href="/split" className="panel card-link">
          <div className="card-title">
            <span className="card-icon">🎯</span> Redeem
          </div>
          <div style={{ color: "var(--muted)", fontSize: 13.5 }}>
            After maturity, redeem PT for principal and YT for accrued yield.
          </div>
        </Link>
      </div>
    </div>
  );
}
