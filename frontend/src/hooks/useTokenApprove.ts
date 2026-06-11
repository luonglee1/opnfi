"use client";

import { useState } from "react";
import { useWriteContract, useReadContract, useAccount } from "wagmi";
import { ERC20ABI } from "@/config/abis";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "@/config/wagmi";

/**
 * Returns { needsApproval, approve, isApproving } for a given token + spender + amount.
 * Call `approve()` to send the approval tx, then re-check needsApproval.
 */
export function useTokenApprove(
  token: `0x${string}` | undefined,
  spender: `0x${string}` | undefined,
  amount: bigint
) {
  const { address } = useAccount();
  const [isApproving, setIsApproving] = useState(false);
  const { writeContractAsync } = useWriteContract();

  const { data: allowance, refetch } = useReadContract({
    address: token,
    abi: ERC20ABI,
    functionName: "allowance",
    args: [address ?? "0x0", spender ?? "0x0"],
    query: { enabled: !!token && !!spender && !!address },
  });

  const needsApproval = allowance !== undefined && amount > 0n && allowance < amount;

  async function approve() {
    if (!token || !spender) return;
    setIsApproving(true);
    try {
      const hash = await writeContractAsync({
        address: token,
        abi: ERC20ABI,
        functionName: "approve",
        args: [spender, amount],
      });
      await waitForTransactionReceipt(wagmiConfig, { hash });
      await refetch();
    } finally {
      setIsApproving(false);
    }
  }

  return { needsApproval, approve, isApproving };
}
