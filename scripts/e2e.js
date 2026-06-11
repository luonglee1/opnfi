/**
 * End-to-end smoke test of every OPNfi user flow against a LIVE deployment,
 * using the deployer wallet. Exercises exactly the paths the frontend uses.
 *
 * Run: npx hardhat run scripts/e2e.js --network opnTestnet
 *
 * Read-mostly + small writes. Uses tiny amounts so it's cheap to run repeatedly.
 */
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const ONE = 10n ** 18n;
const DL = 2n ** 48n;
const f = (x) => ethers.formatUnits(x, 18);
let pass = 0, fail = 0;
const ok = (m) => { console.log("  ✓", m); pass++; };
const bad = (m, e) => { console.log("  ❌", m, "—", e?.message || e); fail++; };

async function main() {
  const [me] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const file = path.join(__dirname, "..", "deployments", `${network.name}-${chainId}.json`);
  const { addresses: a } = JSON.parse(fs.readFileSync(file));
  console.log(`E2E on ${network.name} (chainId ${chainId}) as ${me.address}\n`);

  const usd  = await ethers.getContractAt("MockERC20", a.tUSD);
  const sy   = await ethers.getContractAt("SYToken", a.SY);
  const ytz  = await ethers.getContractAt("YieldTokenization", a.YieldTokenization);
  const pt   = await ethers.getContractAt("PrincipalToken", a.PT);
  const yt   = await ethers.getContractAt("YieldToken", a.YT);
  const amm  = await ethers.getContractAt("PtAmmV2", a.PtAmmV2);
  const router = await ethers.getContractAt("Router", a.Router);

  // ── Reads the Dashboard relies on ──────────────────────────────────────────
  console.log("[1] Read protocol + pool state (Dashboard)");
  try {
    const rate = await sy.exchangeRate();
    const apr = await sy.aprBps();
    const mat = await ytz.maturity();
    const matured = await ytz.matured();
    const [rPt, rSy] = await amm.getReserves();
    const fee = await amm.feeBps();
    const amp = await amm.amp();
    console.log(`     SY rate=${f(rate)} apr=${apr}bps matured=${matured}`);
    console.log(`     pool PT=${f(rPt)} SY=${f(rSy)} fee=${fee} amp=${amp}`);
    if (rPt > 0n && rSy > 0n) ok("pool has liquidity"); else bad("pool empty");
    const ptPrice = (rSy * ONE) / rPt;
    const impl = await ytz.impliedFixedRateBps(ptPrice);
    console.log(`     PT price=${f(ptPrice)} impliedFixedRate=${impl}bps`);
    ok("dashboard reads");
  } catch (e) { bad("dashboard reads", e); }

  // ── Faucet (Split page) ─────────────────────────────────────────────────────
  console.log("[2] Faucet mint tUSD");
  try {
    const before = await usd.balanceOf(me.address);
    await (await usd.mint(me.address, 1000n * ONE)).wait();
    const after = await usd.balanceOf(me.address);
    if (after - before === 1000n * ONE) ok("minted 1000 tUSD"); else bad("mint amount mismatch");
  } catch (e) { bad("faucet", e); }

  // ── depositAndSplit via Router (Split page) ─────────────────────────────────
  console.log("[3] Router.depositAndSplit (100 tUSD)");
  try {
    const amt = 100n * ONE;
    const ptBefore = await pt.balanceOf(me.address);
    const ytBefore = await yt.balanceOf(me.address);
    await (await usd.approve(a.Router, amt)).wait();
    await (await router.depositAndSplit(a.SY, a.YieldTokenization, amt, me.address)).wait();
    const ptGain = (await pt.balanceOf(me.address)) - ptBefore;
    const ytGain = (await yt.balanceOf(me.address)) - ytBefore;
    console.log(`     PT +${f(ptGain)}  YT +${f(ytGain)}`);
    if (ptGain > 0n && ptGain === ytGain) ok("split gives equal PT+YT"); else bad("split PT!=YT");
  } catch (e) { bad("depositAndSplit", e); }

  // ── Buy PT via Router against PtAmmV2 (Trade page — the cast-to-PtAmm path) ──
  console.log("[4] Router.depositAndBuyPT against PtAmmV2 (50 tUSD)");
  try {
    const amt = 50n * ONE;
    const ptBefore = await pt.balanceOf(me.address);
    await (await usd.approve(a.Router, amt)).wait();
    await (await router.depositAndBuyPT(a.SY, a.PtAmmV2, amt, 0n, DL, me.address)).wait();
    const ptGain = (await pt.balanceOf(me.address)) - ptBefore;
    console.log(`     bought ${f(ptGain)} PT`);
    if (ptGain > 0n) ok("depositAndBuyPT works through V2 (PtAmm cast OK)"); else bad("no PT received");
  } catch (e) { bad("depositAndBuyPT(V2)", e); }

  // ── Sell PT directly on PtAmmV2 (Trade page) ────────────────────────────────
  console.log("[5] PtAmmV2.swap sell PT (10 PT)");
  try {
    const amt = 10n * ONE;
    const q = await amm.quote(true, amt);
    const syBefore = await sy.balanceOf(me.address);
    await (await pt.approve(a.PtAmmV2, amt)).wait();
    await (await amm.swap(true, amt, 0n, DL)).wait();
    const syGain = (await sy.balanceOf(me.address)) - syBefore;
    console.log(`     quote=${f(q)} actual=${f(syGain)} SY`);
    if (syGain > 0n) ok("sell PT -> SY"); else bad("no SY received");
  } catch (e) { bad("swap sell PT", e); }

  // ── Add liquidity via Router against PtAmmV2 (Liquidity page) ────────────────
  console.log("[6] Router.depositAndAddLiquidity against PtAmmV2 (20 tUSD + 20 PT)");
  try {
    const syAmt = 20n * ONE, ptAmt = 20n * ONE;
    const lpBefore = await amm.balanceOf(me.address);
    await (await usd.approve(a.Router, syAmt)).wait();
    await (await pt.approve(a.Router, ptAmt)).wait();
    await (await router.depositAndAddLiquidity(a.SY, a.PtAmmV2, syAmt, ptAmt, DL, me.address)).wait();
    const lpGain = (await amm.balanceOf(me.address)) - lpBefore;
    console.log(`     LP +${f(lpGain)}`);
    if (lpGain > 0n) ok("add liquidity through V2"); else bad("no LP minted");
  } catch (e) { bad("depositAndAddLiquidity(V2)", e); }

  // ── Remove liquidity directly (Liquidity page) ──────────────────────────────
  console.log("[7] PtAmmV2.removeLiquidity (10 LP)");
  try {
    const amt = 10n * ONE;
    const ptBefore = await pt.balanceOf(me.address);
    const syBefore = await sy.balanceOf(me.address);
    await (await amm.removeLiquidity(amt)).wait();
    const ptGain = (await pt.balanceOf(me.address)) - ptBefore;
    const syGain = (await sy.balanceOf(me.address)) - syBefore;
    console.log(`     got PT +${f(ptGain)}  SY +${f(syGain)}`);
    if (ptGain > 0n && syGain > 0n) ok("remove liquidity"); else bad("remove gave nothing");
  } catch (e) { bad("removeLiquidity", e); }

  // ── Merge PT+YT -> SY directly (Split page, before maturity) ────────────────
  console.log("[8] YieldTokenization.merge (5 PT+YT)");
  try {
    const amt = 5n * ONE;
    const syBefore = await sy.balanceOf(me.address);
    await (await pt.approve(a.YieldTokenization, amt)).wait();
    await (await yt.approve(a.YieldTokenization, amt)).wait();
    await (await ytz.merge(amt)).wait();
    const syGain = (await sy.balanceOf(me.address)) - syBefore;
    console.log(`     merged -> SY +${f(syGain)}`);
    if (syGain > 0n) ok("merge PT+YT -> SY"); else bad("merge gave no SY");
  } catch (e) { bad("merge", e); }

  // ── SY redeem path (used indirectly) ────────────────────────────────────────
  console.log("[9] SY.redeem (1 SY -> tUSD)");
  try {
    const amt = 1n * ONE;
    const usdBefore = await usd.balanceOf(me.address);
    await (await sy.redeem(me.address, amt)).wait();
    const usdGain = (await usd.balanceOf(me.address)) - usdBefore;
    console.log(`     redeemed -> tUSD +${f(usdGain)}`);
    if (usdGain > 0n) ok("SY redeem"); else bad("redeem gave nothing");
  } catch (e) { bad("SY redeem", e); }

  console.log(`\n=== E2E: ${pass} passed, ${fail} failed ===`);
  if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
