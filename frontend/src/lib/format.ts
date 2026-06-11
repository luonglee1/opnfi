import { formatUnits, parseUnits } from "viem";

export const ONE = 10n ** 18n;

/** Format an 18-decimal bigint to a human string with up to `dp` decimals. */
export function fmt(value: bigint | undefined, dp = 4): string {
  if (value === undefined) return "—";
  const s = formatUnits(value, 18);
  const [intPart, fracPart = ""] = s.split(".");
  if (dp === 0) return intPart;
  const frac = fracPart.slice(0, dp).replace(/0+$/, "");
  return frac ? `${intPart}.${frac}` : intPart;
}

/** Parse a user-entered decimal string to an 18-decimal bigint. Returns 0n on bad input. */
export function parse(value: string): bigint {
  if (!value || isNaN(Number(value))) return 0n;
  try {
    return parseUnits(value as `${number}`, 18);
  } catch {
    return 0n;
  }
}

/** Basis points to a percentage string. */
export function bpsToPct(bps: bigint | undefined, dp = 2): string {
  if (bps === undefined) return "—";
  return `${(Number(bps) / 100).toFixed(dp)}%`;
}

/** A deadline `minutes` from now, as a uint256 timestamp. */
export function deadlineFromNow(minutes = 20): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + minutes * 60);
}

/** Human-readable countdown from now until `unixSeconds`. */
export function countdown(unixSeconds: bigint | undefined): string {
  if (unixSeconds === undefined) return "—";
  const now = Math.floor(Date.now() / 1000);
  let diff = Number(unixSeconds) - now;
  if (diff <= 0) return "Matured";
  const d = Math.floor(diff / 86400);
  diff %= 86400;
  const h = Math.floor(diff / 3600);
  diff %= 3600;
  const m = Math.floor(diff / 60);
  return `${d}d ${h}h ${m}m`;
}

/** Apply a slippage tolerance (in bps) to an expected output amount. */
export function applySlippage(amount: bigint, slippageBps: number): bigint {
  return (amount * BigInt(10_000 - slippageBps)) / 10_000n;
}

export function shortAddr(addr?: string): string {
  if (!addr) return "";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
