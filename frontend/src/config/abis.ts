// Contract ABIs in human-readable form, parsed to viem Abi objects.
import { parseAbi } from "viem";

export const SYTokenABI = parseAbi([
  "function asset() view returns (address)",
  "function exchangeRate() view returns (uint256)",
  "function aprBps() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function previewRedeem(uint256) view returns (uint256)",
  "function deposit(address to, uint256 assetAmount) returns (uint256 shares)",
  "function redeem(address to, uint256 shares) returns (uint256 assetAmount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);

export const YieldTokenizationABI = parseAbi([
  "function PT() view returns (address)",
  "function YT() view returns (address)",
  "function SY() view returns (address)",
  "function maturity() view returns (uint256)",
  "function initialRate() view returns (uint256)",
  "function matured() view returns (bool)",
  "function maturityRate() view returns (uint256)",
  "function split(uint256 syAmount)",
  "function merge(uint256 amount)",
  "function redeemPT(uint256 ptAmount) returns (uint256 syOut)",
  "function redeemYT(uint256 ytAmount) returns (uint256 syOut)",
  "function impliedFixedRateBps(uint256 ptPrice) view returns (uint256)",
  "function previewRedeemPT(uint256 ptAmount) view returns (uint256)",
  "function previewRedeemYT(uint256 ytAmount) view returns (uint256)",
  "function checkMaturity()",
]);

export const PtAmmABI = parseAbi([
  "function pt() view returns (address)",
  "function sy() view returns (address)",
  "function feeBps() view returns (uint256)",
  "function reservePt() view returns (uint256)",
  "function reserveSy() view returns (uint256)",
  "function getReserves() view returns (uint256, uint256)",
  "function quote(bool ptIn, uint256 amountIn) view returns (uint256)",
  "function swap(bool ptIn, uint256 amountIn, uint256 minOut, uint256 deadline) returns (uint256 amountOut)",
  "function addLiquidity(uint256 ptAmount, uint256 syAmount, uint256 deadline) returns (uint256 lpMinted)",
  "function removeLiquidity(uint256 lpAmount) returns (uint256 ptOut, uint256 syOut)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);

export const PtAmmV2ABI = parseAbi([
  "function pt() view returns (address)",
  "function sy() view returns (address)",
  "function feeBps() view returns (uint256)",
  "function maturity() view returns (uint256)",
  "function ampStart() view returns (uint256)",
  "function ampEnd() view returns (uint256)",
  "function amp() view returns (uint256)",
  "function reservePt() view returns (uint256)",
  "function reserveSy() view returns (uint256)",
  "function getReserves() view returns (uint256, uint256)",
  "function quote(bool ptIn, uint256 amountIn) view returns (uint256)",
  "function swap(bool ptIn, uint256 amountIn, uint256 minOut, uint256 deadline) returns (uint256 amountOut)",
  "function addLiquidity(uint256 ptAmount, uint256 syAmount, uint256 deadline) returns (uint256 lpMinted)",
  "function removeLiquidity(uint256 lpAmount) returns (uint256 ptOut, uint256 syOut)",
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function timeToExpiry() view returns (uint256)",
]);

export const RouterABI = parseAbi([
  "function depositAndSplit(address sy, address ytz, uint256 assetAmount, address recipient) returns (uint256 ptYtOut)",
  "function mergeAndRedeem(address sy, address ytz, uint256 amount, address recipient) returns (uint256 assetOut)",
  "function depositAndBuyPT(address sy, address amm, uint256 assetAmount, uint256 minPtOut, uint256 deadline, address recipient) returns (uint256 ptOut)",
  "function depositAndAddLiquidity(address sy, address amm, uint256 syAssetAmount, uint256 ptAmount, uint256 deadline, address recipient) returns (uint256 lpMinted)",
]);

export const ERC20ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);
