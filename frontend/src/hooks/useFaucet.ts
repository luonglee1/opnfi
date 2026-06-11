"use client";

import { useState } from "react";
import { useWriteContract, useAccount } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "@/config/wagmi";
import { ERC20ABI } from "@/config/abis";

const FAUCET_AMOUNT = 10_000n * 10n ** 18n;

/**
 * Mints 10,000 tUSD test tokens to the connected wallet.
 * Only works on networks where MockERC20 is deployed (localhost / OPN testnet).
 */
export function useFaucet(tUSD: `0x${string}` | undefined) {
  const { address } = useAccount();
  const [isMinting, setIsMinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const { writeContractAsync } = useWriteContract();

  async function mint() {
    if (!tUSD || !address) return;
    setError(null);
    setTxHash(null);
    setIsMinting(true);
    try {
      const hash = await writeContractAsync({
        address: tUSD,
        abi: ERC20ABI,
        functionName: "mint",
        args: [address, FAUCET_AMOUNT],
      });
      await waitForTransactionReceipt(wagmiConfig, { hash });
      setTxHash(hash);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIsMinting(false);
    }
  }

  return { mint, isMinting, error, txHash };
}
