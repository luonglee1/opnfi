"use client";

import { useState } from "react";
import { useAccount, useReadContracts, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "@/config/wagmi";
import { useAddresses } from "@/hooks/useAddresses";
import { useTokenApprove } from "@/hooks/useTokenApprove";
import { AmountInput } from "@/components/AmountInput";
import { PtAmmV2ABI, RouterABI, ERC20ABI, SYTokenABI, YieldTokenizationABI } from "@/config/abis";
import { fmt, parse, applySlippage, deadlineFromNow, bpsToPct } from "@/lib/format";

const ONE = 10n ** 18n;
type Tab = "buy" | "sell";

export default function TradePage() {
  const { address, isConnected } = useAccount();
  const addrs = useAddresses();

  const [tab, setTab] = useState<Tab>("buy");
  const [buyAmt, setBuyAmt] = useState("");   // tUSD in → PT out
  const [sellAmt, setSellAmt] = useState(""); // PT in → SY out
  const [slippage, setSlippage] = useState("50"); // bps
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ type: "error" | "success"; msg: string } | null>(null);

  const { writeContractAsync } = useWriteContract();
  const enabled = !!addrs && !!address;

  const buyParsed  = parse(buyAmt);
  const sellParsed = parse(sellAmt);
  const slippageBps = Math.round(Number(slippage));

  const { data, refetch } = useReadContracts({
    contracts: addrs
      ? [
          // balances
          { address: addrs.tUSD,  abi: ERC20ABI,              functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.SY,    abi: SYTokenABI,            functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.PT,    abi: ERC20ABI,              functionName: "balanceOf", args: [address ?? "0x0"] },
          // pool info
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "reservePt" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "reserveSy" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "feeBps" },
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "amp" },
          // quote buy: SY in (ptIn=false) → PT out
          // Router will deposit tUSD→SY first, so quote with buyParsed as approximation
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "quote", args: [false, buyParsed] },
          // quote sell: PT in (ptIn=true) → SY out
          { address: addrs.PtAmmV2, abi: PtAmmV2ABI, functionName: "quote", args: [true, sellParsed] },
          // implied fixed rate
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "maturity" },
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "matured" },
          // preview deposit tUSD→SY for buy
          { address: addrs.SY, abi: SYTokenABI, functionName: "previewDeposit", args: [buyParsed] },
        ]
      : [],
    query: { enabled, refetchInterval: 8000 },
  });

  const tusdBal   = data?.[0]?.result as bigint | undefined;
  const syBal     = data?.[1]?.result as bigint | undefined;
  const ptBal     = data?.[2]?.result as bigint | undefined;
  const reservePt = data?.[3]?.result as bigint | undefined;
  const reserveSy = data?.[4]?.result as bigint | undefined;
  const feeBps    = data?.[5]?.result as bigint | undefined;
  const amp       = data?.[6]?.result as bigint | undefined;
  const quoteBuy  = data?.[7]?.result as bigint | undefined;  // PT out for buyParsed SY in
  const quoteSell = data?.[8]?.result as bigint | undefined;  // SY out for sellParsed PT in
  const maturity  = data?.[9]?.result as bigint | undefined;
  const matured   = data?.[10]?.result as boolean | undefined;
  const previewSy = data?.[11]?.result as bigint | undefined; // SY received from buyParsed tUSD

  // PT spot price = reserveSy / reservePt
  const ptPrice =
    reservePt && reserveSy && reservePt > 0n
      ? (reserveSy * ONE) / reservePt
      : undefined;

  // implied fixed rate bps from spot price
  // fixedRate = (1 - ptPrice) / ptPrice  → bps = (ONE - ptPrice) * 10000 / ptPrice
  const impliedRateBps =
    ptPrice && ptPrice < ONE && ptPrice > 0n
      ? ((ONE - ptPrice) * 10_000n) / ptPrice
      : undefined;

  // use previewSy as the actual SY going into the swap (more accurate than buyParsed)
  const actualSyIn = previewSy && previewSy > 0n ? previewSy : buyParsed;

  // min out with slippage
  const minPtOut  = quoteBuy  ? applySlippage(quoteBuy,  slippageBps) : 0n;
  const minSyOut  = quoteSell ? applySlippage(quoteSell, slippageBps) : 0n;

  // approvals
  const approveTusdRouter = useTokenApprove(addrs?.tUSD, addrs?.Router,   buyParsed);
  const approvePtAmm      = useTokenApprove(addrs?.PT,   addrs?.PtAmmV2,  sellParsed);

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

  async function handleBuy() {
    if (!addrs || !address) return;
    await run(() =>
      writeContractAsync({
        address: addrs.Router,
        abi: RouterABI,
        functionName: "depositAndBuyPT",
        args: [addrs.SY, addrs.PtAmmV2, buyParsed, minPtOut, deadlineFromNow(), address],
      })
    );
  }

  async function handleSell() {
    if (!addrs) return;
    await run(() =>
      writeContractAsync({
        address: addrs.PtAmmV2,
        abi: PtAmmV2ABI,
        functionName: "swap",
        args: [true, sellParsed, minSyOut, deadlineFromNow()],
      })
    );
  }

  if (!isConnected) {
    return (
      <div>
        <h1>Trade PT</h1>
        <div className="alert alert-info">Connect your wallet to continue.</div>
      </div>
    );
  }

  if (!addrs) {
    return (
      <div>
        <h1>Trade PT</h1>
        <div className="alert alert-error">Unsupported network. Switch to OPN Testnet or Hardhat.</div>
      </div>
    );
  }

  return (
    <div>
      <h1>Trade PT</h1>
      <p className="subtitle">
        Buy PT to lock a fixed rate. Sell PT to exit early.
        {matured && <span style={{ color: "var(--accent-2)" }}> Market matured — use Redeem instead.</span>}
      </p>

      {/* Market info */}
      <div className="grid grid-3" style={{ marginBottom: 24 }}>
        <div className="panel">
          <div className="stat-label">PT Spot Price</div>
          <div className="stat-value">{fmt(ptPrice, 4)}</div>
          <div className="stat-sub">SY per PT</div>
        </div>
        <div className="panel">
          <div className="stat-label">Implied Fixed Rate</div>
          <div className="stat-value">{bpsToPct(impliedRateBps)}</div>
          <div className="stat-sub">annualised</div>
        </div>
        <div className="panel">
          <div className="stat-label">Fee / Amp</div>
          <div className="stat-value">{feeBps !== undefined ? `${Number(feeBps) / 100}%` : "—"}</div>
          <div className="stat-sub">Amp: {amp?.toString() ?? "—"}</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="tabs">
        <button className={`tab${tab === "buy" ? " active" : ""}`} onClick={() => { setTab("buy"); setStatus(null); }}>
          Buy PT (fix rate)
        </button>
        <button className={`tab${tab === "sell" ? " active" : ""}`} onClick={() => { setTab("sell"); setStatus(null); }}>
          Sell PT (exit early)
        </button>
      </div>

      {tab === "buy" && (
        <div className="panel">
          <h2>Buy PT with tUSD</h2>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
            Router wraps tUSD → SY then swaps SY → PT in one transaction.
          </p>
          <AmountInput
            label="tUSD to spend"
            value={buyAmt}
            onChange={setBuyAmt}
            balance={tusdBal}
            symbol="tUSD"
          />

          {quoteBuy !== undefined && buyParsed > 0n && (
            <div className="alert alert-info" style={{ marginTop: 12 }}>
              You receive ≈ <strong>{fmt(quoteBuy)}</strong> PT
              &nbsp;·&nbsp;min {fmt(minPtOut)} PT (slippage {Number(slippage) / 100}%)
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
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
              50 bps = 0.5%
            </div>
          </div>

          <div className="spacer" />
          {approveTusdRouter.needsApproval ? (
            <button className="btn" onClick={() => approveTusdRouter.approve()} disabled={approveTusdRouter.isApproving}>
              {approveTusdRouter.isApproving ? "Approving…" : "Approve tUSD"}
            </button>
          ) : (
            <button className="btn" onClick={handleBuy} disabled={loading || buyParsed === 0n || !!matured}>
              {loading ? "Processing…" : "Buy PT"}
            </button>
          )}
        </div>
      )}

      {tab === "sell" && (
        <div className="panel">
          <h2>Sell PT → SY</h2>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
            Swap PT for SY directly on the StableSwap pool.
          </p>
          <AmountInput
            label="PT to sell"
            value={sellAmt}
            onChange={setSellAmt}
            balance={ptBal}
            symbol="PT"
          />

          {quoteSell !== undefined && sellParsed > 0n && (
            <div className="alert alert-info" style={{ marginTop: 12 }}>
              You receive ≈ <strong>{fmt(quoteSell)}</strong> SY
              &nbsp;·&nbsp;min {fmt(minSyOut)} SY (slippage {Number(slippage) / 100}%)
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
          {approvePtAmm.needsApproval ? (
            <button className="btn" onClick={() => approvePtAmm.approve()} disabled={approvePtAmm.isApproving}>
              {approvePtAmm.isApproving ? "Approving…" : "Approve PT"}
            </button>
          ) : (
            <button className="btn" onClick={handleSell} disabled={loading || sellParsed === 0n}>
              {loading ? "Processing…" : "Sell PT"}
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
      </div>
    </div>
  );
}
