// Central hook returning all contract addresses for the connected chain.
import { useChainId } from "wagmi";
import { getAddresses, type ContractAddresses } from "@/config/addresses";

export function useAddresses(): ContractAddresses | null {
  const chainId = useChainId();
  try {
    return getAddresses(chainId);
  } catch {
    return null;
  }
}
