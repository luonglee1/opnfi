"use client";

import { useState } from "react";
import { useAccount, useReadContracts, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "@/config/wagmi";
import { useAddresses } from "@/hooks/useAddresses";
import { useFaucet } from "@/hooks/useFaucet";
import { useTokenApprove } from "@/hooks/useTokenApprove";
import { AmountInput } from "@/components/AmountInput";
import {
  SYTokenABI,
  YieldTokenizationABI,
  RouterABI,
  ERC20ABI,
} from "@/config/abis";
import { fmt, parse, deadlineFromNow } from "@/lib/format";

type Tab = "split" | "merge" | "redeem";

export default function SplitPage() {
  const { address, isConnected } = useAccount();
  const addrs = useAddresses();
  const [tab, setTab] = useState<Tab>("split");

  // inputs
  const [splitAmt, setSplitAmt] = useState("");
  const [mergeAmt, setMergeAmt] = useState("");
  const [redeemPtAmt, setRedeemPtAmt] = useState("");
  const [redeemYtAmt, setRedeemYtAmt] = useState("");

  const [status, setStatus] = useState<{ type: "error" | "success"; msg: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const { writeContractAsync } = useWriteContract();
  const { mint: mintFaucet, isMinting } = useFaucet(addrs?.tUSD);

  const enabled = !!addrs && !!address;

  const { data, refetch } = useReadContracts({
    contracts: addrs
      ? [
          { address: addrs.tUSD, abi: ERC20ABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.SY, abi: SYTokenABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.PT, abi: ERC20ABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.YT, abi: ERC20ABI, functionName: "balanceOf", args: [address ?? "0x0"] },
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "matured" },
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "maturity" },
          // preview split (Router does depositAndSplit: assetAmount → ptYt)
          { address: addrs.SY, abi: SYTokenABI, functionName: "previewDeposit", args: [parse(splitAmt)] },
          // preview redeemPT
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "previewRedeemPT", args: [parse(redeemPtAmt)] },
          // preview redeemYT
          { address: addrs.YieldTokenization, abi: YieldTokenizationABI, functionName: "previewRedeemYT", args: [parse(redeemYtAmt)] },
        ]
      : [],
    query: { enabled, refetchInterval: 8000 },
  });

  const tusdBal   = data?.[0]?.result as bigint | undefined;
  const syBal     = data?.[1]?.result as bigint | undefined;
  const ptBal     = data?.[2]?.result as bigint | undefined;
  const ytBal     = data?.[3]?.result as bigint | undefined;
  const matured   = data?.[4]?.result as boolean | undefined;
  const maturity  = data?.[5]?.result as bigint | undefined;
  const previewSy = data?.[6]?.result as bigint | undefined;
  const previewRedeemPt = data?.[7]?.result as bigint | undefined;
  const previewRedeemYt = data?.[8]?.result as bigint | undefined;

  // approvals — Router needs tUSD for depositAndSplit
  const splitParsed = parse(splitAmt);
  const mergeParsed = parse(mergeAmt);
  const redeemPtParsed = parse(redeemPtAmt);
  const redeemYtParsed = parse(redeemYtAmt);

  const approveTusd = useTokenApprove(addrs?.tUSD, addrs?.Router, splitParsed);
  const approvePt   = useTokenApprove(addrs?.PT, addrs?.YieldTokenization, redeemPtParsed);
  const approveYt   = useTokenApprove(addrs?.YT, addrs?.YieldTokenization, redeemYtParsed);
  // merge: YT + PT both go to YieldTokenization
  const approvePtMerge = useTokenApprove(addrs?.PT, addrs?.YieldTokenization, mergeParsed);
  const approveYtMerge = useTokenApprove(addrs?.YT, addrs?.YieldTokenization, mergeParsed);

  async function run(fn: () => Promise<`0x${string}`>) {
    setStatus(null);
    setLoading(true);
    try {
      const hash = await fn();
      await waitForTransactionReceipt(wagmiConfig, { hash });
      setStatus({ type: "success", msg: `Transaction confirmed: ${hash.slice(0, 18)}…` });
      await refetch();
    } catch (e: unknown) {
      setStatus({ type: "error", msg: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }

  async function handleSplit() {
    if (!addrs || !address) return;
    await run(() =>
      writeContractAsync({
        address: addrs.Router,
        abi: RouterABI,
        functionName: "depositAndSplit",
        args: [addrs.SY, addrs.YieldTokenization, splitParsed, address],
      })
    );
  }

  async function handleMerge() {
    if (!addrs) return;
    await run(() =>
      writeContractAsync({
        address: addrs.YieldTokenization,
        abi: YieldTokenizationABI,
        functionName: "merge",
        args: [mergeParsed],
      })
    );
  }

  async function handleRedeemPT() {
    if (!addrs) return;
    await run(() =>
      writeContractAsync({
        address: addrs.YieldTokenization,
        abi: YieldTokenizationABI,
        functionName: "redeemPT",
        args: [redeemPtParsed],
      })
    );
  }

  async function handleRedeemYT() {
    if (!addrs) return;
    await run(() =>
      writeContractAsync({
        address: addrs.YieldTokenization,
        abi: YieldTokenizationABI,
        functionName: "redeemYT",
        args: [redeemYtParsed],
      })
    );
  }

  if (!isConnected) {
    return (
      <div>
        <h1>Deposit & Split</h1>
        <div className="alert alert-info">Connect your wallet to continue.</div>
      </div>
    );
  }

  if (!addrs) {
    return (
      <div>
        <h1>Deposit & Split</h1>
        <div className="alert alert-error">Unsupported network. Switch to OPN Testnet or Hardhat.</div>
      </div>
    );
  }

  const maturityDate = maturity
    ? new Date(Number(maturity) * 1000).toLocaleDateString()
    : "—";

  return (
    <div>
      <h1>Deposit & Split</h1>
      <p className="subtitle">
        Wrap tUSD → SY, then split into PT + YT.{" "}
        {matured ? (
          <span style={{ color: "var(--accent-2)" }}>Market matured — redeem now.</span>
        ) : (
          <span>Matures {maturityDate}.</span>
        )}
      </p>

      {/* Faucet */}
      <div style={{ marginBottom: 20 }}>
        <button
          className="btn btn-ghost"
          style={{ width: "auto" }}
          onClick={async () => { await mintFaucet(); await refetch(); }}
          disabled={isMinting}
        >
          {isMinting ? "Minting…" : "🚰 Get 10,000 test tUSD"}
        </button>
      </div>

      {/* Tabs */}
      <div className="tabs">
        {(["split", "merge", "redeem"] as Tab[]).map((t) => (
          <button
            key={t}
            className={`tab${tab === t ? " active" : ""}`}
            onClick={() => { setTab(t); setStatus(null); }}
          >
            {t === "split" ? "Deposit & Split" : t === "merge" ? "Merge & Redeem" : "Redeem at Maturity"}
          </button>
        ))}
      </div>

      {tab === "split" && (
        <div className="panel">
          <h2>Deposit tUSD → PT + YT</h2>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
            Router wraps your tUSD into SY and splits into equal PT + YT in one transaction.
          </p>
          <AmountInput
            label="tUSD amount"
            value={splitAmt}
            onChange={setSplitAmt}
            balance={tusdBal}
            symbol="tUSD"
          />
          {previewSy !== undefined && splitParsed > 0n && (
            <div className="alert alert-info" style={{ marginTop: 12 }}>
              You will receive ≈ <strong>{fmt(previewSy)}</strong> PT + <strong>{fmt(previewSy)}</strong> YT
            </div>
          )}
          <div className="spacer" />
          {approveTusd.needsApproval ? (
            <button className="btn" onClick={() => approveTusd.approve()} disabled={approveTusd.isApproving || loading}>
              {approveTusd.isApproving ? "Approving…" : "Approve tUSD"}
            </button>
          ) : (
            <button className="btn" onClick={handleSplit} disabled={loading || splitParsed === 0n}>
              {loading ? "Processing…" : "Deposit & Split"}
            </button>
          )}
        </div>
      )}

      {tab === "merge" && (
        <div className="panel">
          <h2>Merge PT + YT → SY</h2>
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 18 }}>
            Burn equal amounts of PT + YT to reclaim the underlying SY before maturity.
          </p>
          <AmountInput
            label="PT + YT amount (equal)"
            value={mergeAmt}
            onChange={setMergeAmt}
            balance={ptBal !== undefined && ytBal !== undefined ? (ptBal < ytBal ? ptBal : ytBal) : undefined}
            symbol="PT/YT"
          />
          <div className="spacer" />
          {(approvePtMerge.needsApproval || approveYtMerge.needsApproval) ? (
            <div style={{ display: "flex", gap: 10 }}>
              {approvePtMerge.needsApproval && (
                <button className="btn btn-secondary" onClick={() => approvePtMerge.approve()} disabled={approvePtMerge.isApproving}>
                  {approvePtMerge.isApproving ? "Approving PT…" : "Approve PT"}
                </button>
              )}
              {approveYtMerge.needsApproval && (
                <button className="btn btn-secondary" onClick={() => approveYtMerge.approve()} disabled={approveYtMerge.isApproving}>
                  {approveYtMerge.isApproving ? "Approving YT…" : "Approve YT"}
                </button>
              )}
            </div>
          ) : (
            <button className="btn" onClick={handleMerge} disabled={loading || mergeParsed === 0n}>
              {loading ? "Processing…" : "Merge & Redeem"}
            </button>
          )}
        </div>
      )}

      {tab === "redeem" && (
        <div className="panel">
          <h2>Redeem at Maturity</h2>
          {!matured && (
            <div className="alert alert-info" style={{ marginBottom: 16 }}>
              Market has not matured yet. Matures {maturityDate}.
            </div>
          )}

          {/* Redeem PT */}
          <div style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 15 }}>Redeem PT → principal</h2>
            <AmountInput
              label="PT amount"
              value={redeemPtAmt}
              onChange={setRedeemPtAmt}
              balance={ptBal}
              symbol="PT"
              disabled={!matured}
            />
            {previewRedeemPt !== undefined && redeemPtParsed > 0n && (
              <div className="alert alert-info" style={{ marginTop: 8 }}>
                You will receive ≈ <strong>{fmt(previewRedeemPt)}</strong> SY
              </div>
            )}
            <div className="spacer" />
            {approvePt.needsApproval ? (
              <button className="btn" onClick={() => approvePt.approve()} disabled={approvePt.isApproving || !matured}>
                {approvePt.isApproving ? "Approving…" : "Approve PT"}
              </button>
            ) : (
              <button className="btn" onClick={handleRedeemPT} disabled={loading || !matured || redeemPtParsed === 0n}>
                {loading ? "Processing…" : "Redeem PT"}
              </button>
            )}
          </div>

          {/* Redeem YT */}
          <div>
            <h2 style={{ fontSize: 15 }}>Redeem YT → accrued yield</h2>
            <AmountInput
              label="YT amount"
              value={redeemYtAmt}
              onChange={setRedeemYtAmt}
              balance={ytBal}
              symbol="YT"
              disabled={!matured}
            />
            {previewRedeemYt !== undefined && redeemYtParsed > 0n && (
              <div className="alert alert-info" style={{ marginTop: 8 }}>
                You will receive ≈ <strong>{fmt(previewRedeemYt)}</strong> SY (pure yield)
              </div>
            )}
            <div className="spacer" />
            {approveYt.needsApproval ? (
              <button className="btn" onClick={() => approveYt.approve()} disabled={approveYt.isApproving || !matured}>
                {approveYt.isApproving ? "Approving…" : "Approve YT"}
              </button>
            ) : (
              <button className="btn" onClick={handleRedeemYT} disabled={loading || !matured || redeemYtParsed === 0n}>
                {loading ? "Processing…" : "Redeem YT"}
              </button>
            )}
          </div>
        </div>
      )}

      {status && (
        <div className={`alert alert-${status.type}`} style={{ marginTop: 16 }}>
          {status.msg}
        </div>
      )}

      {/* Balances summary */}
      <div className="section-title">Your Balances</div>
      <div className="panel">
        <div className="row"><span className="row-token"><span className="token-chip chip-tusd">$</span><span className="muted">tUSD</span></span><span className="hl">{fmt(tusdBal)}</span></div>
        <div className="row"><span className="row-token"><span className="token-chip chip-sy">SY</span><span className="muted">SY</span></span><span className="hl">{fmt(syBal)}</span></div>
        <div className="row"><span className="row-token"><span className="token-chip chip-pt">PT</span><span className="muted">PT</span></span><span className="hl">{fmt(ptBal)}</span></div>
        <div className="row"><span className="row-token"><span className="token-chip chip-yt">YT</span><span className="muted">YT</span></span><span className="hl">{fmt(ytBal)}</span></div>
      </div>
    </div>
  );
}
