// Contract addresses per network.
// After deploying to OPN testnet, fill in the addresses below.
// For local dev: run `npx hardhat run scripts/deploy.js --network hardhat`
// and paste the printed addresses here.

export type ContractAddresses = {
  tUSD: `0x${string}`;
  SY: `0x${string}`;
  YieldTokenization: `0x${string}`;
  PT: `0x${string}`;
  YT: `0x${string}`;
  PtAmm: `0x${string}`;
  PtAmmV2: `0x${string}`;
  Router: `0x${string}`;
};

// OPN Testnet (chainId 984)
export const OPN_TESTNET_ADDRESSES: ContractAddresses = {
  tUSD: "0x2DE25608807F604D9f11A45a7c62bd4a004A7c4F",
  SY: "0x7a096600613B2738e4DBef2C1C757Ef4C1b57aa8",
  YieldTokenization: "0xE097927D32bfD7a0b8c2bd1579290F27Ce597632",
  PT: "0xdD8773Ad4AB764Bf83DB92FD3aFfFEDa16179e4e",
  YT: "0x5077366Bd0419Fb88472C0818Ae60853e1A217Ad",
  PtAmm: "0x28ECe4A9609A128181ac92B7dCB47C3840802587",
  PtAmmV2: "0x5e5Ca4E811B912809Cc77407e868Bcb65a5F9d79",
  Router: "0xd4D5340E706B39B2f67084d6B33E9B833ca21B22",
};

// Hardhat localhost (chainId 31337) — filled with typical deterministic addresses
// from a fresh `npx hardhat run scripts/deploy.js --network hardhat`
export const LOCALHOST_ADDRESSES: ContractAddresses = {
  tUSD: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  SY: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  YieldTokenization: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
  PT: "0x75537828f2ce51be7289709686A69CbFDbB714F1",
  YT: "0xE451980132E65465d0a498c53f0b5227326Dd73F",
  PtAmm: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9",
  PtAmmV2: "0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9",
  Router: "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
};

export const ADDRESSES_BY_CHAIN: Record<number, ContractAddresses> = {
  984:   OPN_TESTNET_ADDRESSES,
  31337: LOCALHOST_ADDRESSES,
};

export function getAddresses(chainId: number): ContractAddresses {
  const addr = ADDRESSES_BY_CHAIN[chainId];
  if (!addr) throw new Error(`No contract addresses configured for chainId ${chainId}`);
  return addr;
}
