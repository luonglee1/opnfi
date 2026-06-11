"use client";

import { useState } from "react";
import { useAccount, useReadContracts, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "@/config/wagmi";
import { useAddresses } from "@/hooks/useAddresses";
import { useTokenApprove } from "@/hooks/useTokenApprove";
import { AmountInput } from "@/components/AmountInput";
import { PtAmmV2ABI, RouterABI, ERC20ABI, SYTokenABI } from "@/config/abis";
import { fmt, parse, applySlippage, deadlineFromNow } from "@/lib/format";

const ONE = 10n ** 18n;
type Tab = "add" | "remove";

export default function LiquidityPage() {
  const { address, isConnected } = useAccount();
  const addrs = useAddresses();

  const [tab, setTab] = useState<Tab>("add");

  // Add liquidity inputs
  const [syAmt, setSyAmt]   = useState(""); // tUSD → SY (Router handles wrap)
  const [ptAmt, setPtAmt]   = useState(""); // PT to pair
  const [slippage, setSlippage] = useState("50");

  // Remove liquidity input
  const [lpAmt, setLpAmt] = useState("");

  const [loading, setLoading] = useState(false);
  const [status, setStatus]   = useState<{ type: "error" | "success"; msg: string } | null>(null);

  const { writeContractAsync } = useWriteContract();
  const enabled = !!addrs && !!address;

  const syParsed = parse(syAmt);
  const ptParsed = parse(ptAmt);
  const lpParsed = parse(lpAmt);
  const slippageBps = Math.round(Number(slippage));

  const { data, refetch } = useReadContracts({
    contracts: addrs
      ? [
          // balances
          { address: addrs.tUSD,    abi: ERC20ABI,    functionName: "balanceOf",  args: [address ?? "0x0"] },
          { address: addrs.SY,      abi: SYTokenABI,  functionName: "balanceOf",  args: [address ?? "0x0"] },
          { address: addrs.PT,      abi: ERC20ABI,    functionName: "balanceOf",  args: [address ?? "0x0"] },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI,  functionName: "balanceOf",  args: [address ?? "0x0"] },
          // pool
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "reservePt" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "reserveSy" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "totalSupply" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "feeBps" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "amp" },
          // preview deposit tUSD→SY
          { address: addrs.SY, abi: SYTokenABI, functionName: "previewDeposit", args: [syParsed] },
        ]
      : [],
    query: { enabled, refetchInterval: 8000 },
  });

  const tusdBal   = data?.[0]?.result as bigint | undefined;
  const syBal     = data?.[1]?.result as bigint | undefined;
  const ptBal     = data?.[2]?.result as bigint | undefined;
  const lpBal     = data?.[3]?.result as bigint | undefined;
  const reservePt = data?.[4]?.result as bigint | undefined;
  const reserveSy = data?.[5]?.result as bigint | undefined;
  const totalLp   = data?.[6]?.result as bigint | undefined;
  const feeBps    = data?.[7]?.result as bigint | undefined;
  const amp       = data?.[8]?.result as bigint | undefined;
  const previewSy = data?.[9]?.result as bigint | undefined;

  // LP share of pool
  const lpShare =
    lpBal && totalLp && totalLp > 0n
      ? (lpBal * 10_000n) / totalLp
      : 0n;

  // Estimate LP out for add: proportional to pool
  // If pool is empty, LP ≈ sqrt(ptAmt * syAmt); otherwise use ratio
  const estimatedLpOut: bigint | undefined = (() => {
    if (!reservePt || !reserveSy || !totalLp) return undefined;
    if (reservePt === 0n || reserveSy === 0n) return undefined;
    const actualSy = previewSy && previewSy > 0n ? previewSy : syParsed;
    if (ptParsed === 0n || actualSy === 0n) return undefined;
    // LP minted = min(ptIn/reservePt, syIn/reserveSy) * totalLp
    const fromPt = (ptParsed * totalLp) / reservePt;
    const fromSy = (actualSy * totalLp) / reserveSy;
    return fromPt < fromSy ? fromPt : fromSy;
  })();

  // Estimate PT + SY out for remove
  const estimatedPtOut: bigint | undefined =
    lpParsed > 0n && reservePt && totalLp && totalLp > 0n
      ? (lpParsed * reservePt) / totalLp
      : undefined;
  const estimatedSyOut: bigint | undefined =
    lpParsed > 0n && reserveSy && totalLp && totalLp > 0n
      ? (lpParsed * reserveSy) / totalLp
      : undefined;

  const minLpOut = estimatedLpOut ? applySlippage(estimatedLpOut, slippageBps) : 0n;

  // approvals for add liquidity via Router
  const approveTusdRouter = useTokenApprove(addrs?.tUSD,    addrs?.Router,   syParsed);
  const approvePtRouter   = useTokenApprove(addrs?.PT,      addrs?.Router,   ptParsed);
  // approval for remove liquidity (LP token → AMM)
  const approveLpAmm      = useTokenApprove(addrs?.PtAmmV2, addrs?.PtAmmV2,  lpParsed);

  async function run(fn: () => Promise<`0x${string}`>) {
    setStatus(null);
    setLoading(true);
    try {
      const hash = await fn();
      await waitForTransactionReceipt(wagmiConfig, { hash });
      setStatus({ type: "success", msg: `Confirmed: ${hash.slice(0, 18)}…` });
      await refetch();
    } catch (e: unknown) {
      setStatus({ type: "error", msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }

  async function handleAdd() {
    if (!addrs || !address) return;
    await run(() =>
      writeContractAsync({
        address: addrs.Router,
        abi: RouterABI,
        functionName: "depositAndAddLiquidity",
        args: [addrs.SY, addrs.PtAmmV2, syParsed, ptParsed, deadlineFromNow(), address],
      })
    );
  }

  async function handleRemove() {
    if (!addrs) return;
    await run(() =>
      writeContractAsync({
        address: addrs.PtAmmV2,
        abi: PtAmmV2ABI,
        functionName: "removeLiquidity",
        args: [lpParsed],
      })
    );
  }

  if (!isConnected) {
    return (
      <div>
        <h1>Liquidity</h1>
        <div className="alert alert-info">Connect your wallet to continue.</div>
      </div>
    );
  }

  if (!addrs) {
    return (
      <div>
        <h1>Liquidity</h1>
        <div className="alert alert-error">Unsupported network. Switch to OPN Testnet or Hardhat.</div>
      </div>
    );
  }

  return (
    <div>
      <h1>Liquidity</h1>
      <p className="subtitle">
        Provide PT + SY to the StableSwap pool (PtAmmV2) and earn swap fees.
      </p>

      {/* Pool stats */}
      <div className="grid grid-3" style={{ marginBottom: 24 }}>
        <div className="panel">
          <div className="stat-label">Pool Reserves</div>
          <div className="stat-value" style={{ fontSize: 18 }}>
            {fmt(reservePt, 2)} PT
          </div>
          <div className="stat-sub">{fmt(reserveSy, 2)} SY</div>
        </div>
        <div className="panel">
          <div className="stat-label">Your LP Balance</div>
          <div className="stat-value">{fmt(lpBal, 4)}</div>
          <div className="stat-sub">
            {Number(lpShare) / 100}% of pool
          </div>
        </div>
        <div className="panel">
          <div className="stat-label">Fee / Amp</div>
          <div className="stat-value">
            {feeBps !== undefined ? `${Number(feeBps) / 100}%` : "—"}
          </div>
          <div className="stat-sub">Amp: {amp?.toString() ?? "—"}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="tabs">
        <button
          className={`tab${tab === "add" ? " active" : ""}`}
          onClick={() => { setTab("add"); setStatus(null); }}
        >
          Add Liquidity
        </button>
        <button
          className={`tab${tab === "remove" ? " active" : ""}`}
          onClick={() => { setTab("remove"); setStatus(null); }}
        >
          Remove Liquidity
        </button>
      </div>

      {tab === "add" && (
        <div className="panel">
          <h2>Add Liquidity</h2>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
            Router wraps tUSD → SY, then deposits SY + PT into the pool.
            The ratio should roughly match the pool (PT/SY ≈{" "}
            {reservePt && reserveSy && reserveSy > 0n
              ? fmt((reservePt * ONE) / reserveSy, 4)
              : "—"}
            ).
          </p>

          <AmountInput
            label="tUSD amount (→ SY)"
            value={syAmt}
            onChange={setSyAmt}
            balance={tusdBal}
            symbol="tUSD"
          />
          <div className="spacer" />
          <AmountInput
            label="PT amount"
            value={ptAmt}
            onChange={setPtAmt}
            balance={ptBal}
            symbol="PT"
          />

          {previewSy !== undefined && syParsed > 0n && (
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
              {fmt(syParsed)} tUSD → ≈ {fmt(previewSy)} SY
            </div>
          )}

          {estimatedLpOut !== undefined && estimatedLpOut > 0n && (
            <div className="alert alert-info" style={{ marginTop: 12 }}>
              You will receive ≈ <strong>{fmt(estimatedLpOut)}</strong> LP tokens
              &nbsp;·&nbsp;min {fmt(minLpOut)} LP ({Number(slippage) / 100}% slippage)
            </div>
          )}

          <div style={{ marginTop: 16 }}>
            <label>Slippage tolerance (bps)</label>
            <input
              inputMode="numeric"
              value={slippage}
              onChange={(e) => setSlippage(e.target.value.replace(/\D/g, ""))}
              style={{ maxWidth: 120 }}
            />
          </div>

          <div className="spacer" />

          {approveTusdRouter.needsApproval || approvePtRouter.needsApproval ? (
            <div style={{ display: "flex", gap: 10 }}>
              {approveTusdRouter.needsApproval && (
                <button
                  className="btn btn-secondary"
                  onClick={() => approveTusdRouter.approve()}
                  disabled={approveTusdRouter.isApproving}
                >
                  {approveTusdRouter.isApproving ? "Approving…" : "Approve tUSD"}
                </button>
              )}
              {approvePtRouter.needsApproval && (
                <button
                  className="btn btn-secondary"
                  onClick={() => approvePtRouter.approve()}
                  disabled={approvePtRouter.isApproving}
                >
                  {approvePtRouter.isApproving ? "Approving…" : "Approve PT"}
                </button>
              )}
            </div>
          ) : (
            <button
              className="btn"
              onClick={handleAdd}
              disabled={loading || syParsed === 0n || ptParsed === 0n}
            >
              {loading ? "Processing…" : "Add Liquidity"}
            </button>
          )}
        </div>
      )}

      {tab === "remove" && (
        <div className="panel">
          <h2>Remove Liquidity</h2>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
            Burn LP tokens to receive proportional PT + SY.
          </p>

          <AmountInput
            label="LP tokens to burn"
            value={lpAmt}
            onChange={setLpAmt}
            balance={lpBal}
            symbol="LP"
          />

          {estimatedPtOut !== undefined && estimatedSyOut !== undefined && lpParsed > 0n && (
            <div className="alert alert-info" style={{ marginTop: 12 }}>
              You will receive ≈ <strong>{fmt(estimatedPtOut)}</strong> PT
              {" "}+ <strong>{fmt(estimatedSyOut)}</strong> SY
            </div>
          )}

          <div className="spacer" />

          {approveLpAmm.needsApproval ? (
            <button
              className="btn"
              onClick={() => approveLpAmm.approve()}
              disabled={approveLpAmm.isApproving}
            >
              {approveLpAmm.isApproving ? "Approving…" : "Approve LP"}
            </button>
          ) : (
            <button
              className="btn"
              onClick={handleRemove}
              disabled={loading || lpParsed === 0n}
            >
              {loading ? "Processing…" : "Remove Liquidity"}
            </button>
          )}
        </div>
      )}

      {status && (
        <div className={`alert alert-${status.type}`} style={{ marginTop: 16 }}>
          {status.msg}
        </div>
      )}

      {/* Balances */}
      <div className="section-title">Your Balances</div>
      <div className="panel">
        <div className="row"><span className="row-token"><span className="token-chip chip-tusd">$</span><span className="muted">tUSD</span></span><span className="hl">{fmt(tusdBal)}</span></div>
        <div className="row"><span className="row-token"><span className="token-chip chip-sy">SY</span><span className="muted">SY</span></span><span className="hl">{fmt(syBal)}</span></div>
        <div className="row"><span className="row-token"><span className="token-chip chip-pt">PT</span><span className="muted">PT</span></span><span className="hl">{fmt(ptBal)}</span></div>
        <div className="row"><span className="row-token"><span className="token-chip chip-lp">LP</span><span className="muted">PtAmmV2 LP</span></span><span className="hl">{fmt(lpBal)}</span></div>
      </div>
    </div>
  );
}
