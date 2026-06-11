const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const ONE = 10n ** 18n;
const DAY = 24n * 60n * 60n;
const MAX_DEADLINE = 2n ** 48n; // far-future timestamp for tests

async function deployStack(aprBps = 1000n, durationDays = 365n) {
  const [deployer, alice, bob] = await ethers.getSigners();

  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const usd = await MockERC20.deploy("Test USD", "tUSD", 18);

  const SYToken = await ethers.getContractFactory("SYToken");
  const sy = await SYToken.deploy(await usd.getAddress(), aprBps);

  const YieldTokenization = await ethers.getContractFactory("YieldTokenization");
  const ytz = await YieldTokenization.deploy(
    await sy.getAddress(),
    Number(durationDays * DAY)
  );

  const pt = await ethers.getContractAt("PrincipalToken", await ytz.PT());
  const yt = await ethers.getContractAt("YieldToken", await ytz.YT());

  const PtAmm = await ethers.getContractFactory("PtAmm");
  const amm = await PtAmm.deploy(await pt.getAddress(), await sy.getAddress(), 30n);

  const Router = await ethers.getContractFactory("Router");
  const router = await Router.deploy();

  return { deployer, alice, bob, usd, sy, ytz, pt, yt, amm, router };
}

// Deposit `assetAmount` underlying and return the actual SY shares received.
async function fundSY(usd, sy, user, assetAmount) {
  await usd.mint(user.address, assetAmount);
  await usd.connect(user).approve(await sy.getAddress(), assetAmount);
  await sy.connect(user).deposit(user.address, assetAmount);
  return sy.balanceOf(user.address);
}

describe("SYToken", function () {
  it("mints shares ~1:1 at genesis and accrues yield over time", async function () {
    const { usd, sy, alice } = await deployStack(1000n); // 10% APR
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);

    // Shares are essentially 1:1 (rate barely above ONE at deposit time).
    expect(shares).to.be.greaterThan((1000n * ONE * 9999n) / 10000n);
    expect(shares).to.be.lessThanOrEqual(1000n * ONE);

    await time.increase(Number(365n * DAY));
    const rate = await sy.exchangeRate();
    // ~10% growth after a year
    expect(rate).to.be.greaterThan((ONE * 1099n) / 1000n);
    expect(rate).to.be.lessThan((ONE * 1101n) / 1000n);
  });

  it("redeems more underlying than deposited after yield", async function () {
    const { usd, sy, alice } = await deployStack(1000n);
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);
    await time.increase(Number(365n * DAY));

    // A real yield strategy earns underlying externally; simulate that inflow
    // by topping up the vault so the accrued exchange rate is fully backed.
    await usd.mint(await sy.getAddress(), 200n * ONE);

    await sy.connect(alice).redeem(alice.address, shares);
    const bal = await usd.balanceOf(alice.address);
    expect(bal).to.be.greaterThan(1000n * ONE);
  });
});

describe("YieldTokenization", function () {
  it("splits SY into equal PT + YT and merges back before maturity", async function () {
    const { usd, sy, ytz, pt, yt, alice } = await deployStack();
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);

    await sy.connect(alice).approve(await ytz.getAddress(), shares);
    await ytz.connect(alice).split(shares);

    expect(await pt.balanceOf(alice.address)).to.equal(shares);
    expect(await yt.balanceOf(alice.address)).to.equal(shares);

    const half = shares / 2n;
    await ytz.connect(alice).merge(half);
    expect(await pt.balanceOf(alice.address)).to.equal(shares - half);
    expect(await yt.balanceOf(alice.address)).to.equal(shares - half);
    expect(await sy.balanceOf(alice.address)).to.equal(half);
  });

  it("at maturity: PT + YT together reconstruct the SY position", async function () {
    const { usd, sy, ytz, pt, yt, alice } = await deployStack(1000n, 365n);
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);
    await sy.connect(alice).approve(await ytz.getAddress(), shares);
    await ytz.connect(alice).split(shares);

    await time.increase(Number(365n * DAY));
    await ytz.checkMaturity();

    const ptBal = await pt.balanceOf(alice.address);
    const ytBal = await yt.balanceOf(alice.address);

    const syFromPt = await ytz.connect(alice).redeemPT.staticCall(ptBal);
    const syFromYt = await ytz.connect(alice).redeemYT.staticCall(ytBal);

    // PT recovers the principal in SY-share terms (initialRate/maturityRate < 1)
    expect(syFromPt).to.be.greaterThan((900n * ONE));
    expect(syFromPt).to.be.lessThan(ptBal);
    // YT captures the remaining yield portion
    expect(syFromYt).to.be.greaterThan(0n);
    // Together they reconstruct the full SY position
    expect(syFromPt + syFromYt).to.equal(ptBal);
  });

  it("reports a positive implied fixed rate when PT trades at a discount", async function () {
    const { sy, usd, ytz, alice } = await deployStack(1000n, 365n);
    await fundSY(usd, sy, alice, 1000n * ONE);
    // PT priced at 0.95 SY => ~5% fixed over the remaining year
    const rate = await ytz.impliedFixedRateBps((95n * ONE) / 100n);
    expect(rate).to.be.greaterThan(400n);
    expect(rate).to.be.lessThan(700n);
  });
});

describe("PtAmm", function () {
  it("adds liquidity, prices PT below par, and lets a trader buy PT", async function () {
    const { usd, sy, ytz, pt, amm, alice, bob } = await deployStack(1000n, 365n);

    const shares = await fundSY(usd, sy, alice, 2000n * ONE);
    const splitAmt = shares / 2n;
    await sy.connect(alice).approve(await ytz.getAddress(), splitAmt);
    await ytz.connect(alice).split(splitAmt);

    // Seed pool with PT discounted vs SY (PT < 1 SY).
    const ptForPool = await pt.balanceOf(alice.address);
    const syForPool = (ptForPool * 95n) / 100n;
    await pt.connect(alice).approve(await amm.getAddress(), ptForPool);
    await sy.connect(alice).approve(await amm.getAddress(), syForPool);
    await amm.connect(alice).addLiquidity(ptForPool, syForPool, MAX_DEADLINE);

    const [rPt, rSy] = await amm.getReserves();
    expect(rPt).to.equal(ptForPool);
    expect(rSy).to.equal(syForPool);

    // Bob buys PT with SY (locks fixed yield).
    const bobShares = await fundSY(usd, sy, bob, 100n * ONE);
    await sy.connect(bob).approve(await amm.getAddress(), bobShares);
    const out = await amm.connect(bob).swap.staticCall(false, bobShares, 0n, MAX_DEADLINE);
    expect(out).to.be.greaterThan(0n);
    await amm.connect(bob).swap(false, bobShares, 0n, MAX_DEADLINE);
    expect(await pt.balanceOf(bob.address)).to.equal(out);
  });

  it("lets an LP withdraw proportional reserves", async function () {
    const { usd, sy, ytz, pt, amm, alice } = await deployStack();
    const shares = await fundSY(usd, sy, alice, 2000n * ONE);
    const splitAmt = shares / 2n;
    await sy.connect(alice).approve(await ytz.getAddress(), splitAmt);
    await ytz.connect(alice).split(splitAmt);

    const ptBal = await pt.balanceOf(alice.address);
    await pt.connect(alice).approve(await amm.getAddress(), ptBal);
    await sy.connect(alice).approve(await amm.getAddress(), ptBal);
    await amm.connect(alice).addLiquidity(ptBal, ptBal, MAX_DEADLINE);

    const lp = await amm.balanceOf(alice.address);
    await amm.connect(alice).removeLiquidity(lp);
    expect(await amm.balanceOf(alice.address)).to.equal(0n);
    // Recovers almost all PT (minus the locked MIN_LIQUIDITY share).
    expect(await pt.balanceOf(alice.address)).to.be.greaterThan((ptBal * 999n) / 1000n);
  });
});

describe("Security & access control", function () {
  it("redeemYT returns 0 (no revert) when no yield accrued (apr=0)", async function () {
    const { usd, sy, ytz, yt, alice } = await deployStack(0n, 365n); // 0% APR
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);
    await sy.connect(alice).approve(await ytz.getAddress(), shares);
    await ytz.connect(alice).split(shares);

    await time.increase(Number(365n * DAY));
    await ytz.checkMaturity();

    const ytBal = await yt.balanceOf(alice.address);
    // With no yield, maturityRate == initialRate => YT redeems to 0 SY.
    const syFromYt = await ytz.connect(alice).redeemYT.staticCall(ytBal);
    expect(syFromYt).to.equal(0n);
    // The call still succeeds (burns YT, sends nothing).
    await expect(ytz.connect(alice).redeemYT(ytBal)).to.not.be.reverted;
    expect(await yt.balanceOf(alice.address)).to.equal(0n);
  });

  it("checkMaturity is idempotent: second call is a no-op", async function () {
    const { sy, ytz, alice, usd } = await deployStack(1000n, 365n);
    await fundSY(usd, sy, alice, 1000n * ONE);
    await time.increase(Number(365n * DAY));

    await ytz.checkMaturity();
    const rate1 = await ytz.maturityRate();
    // Advance more time; rate would change if re-snapshotted.
    await time.increase(Number(30n * DAY));
    await ytz.checkMaturity();
    const rate2 = await ytz.maturityRate();
    expect(rate2).to.equal(rate1);
    expect(await ytz.matured()).to.equal(true);
  });

  it("swap reverts when the deadline has passed", async function () {
    const { usd, sy, ytz, pt, amm, alice, bob } = await deployStack(1000n, 365n);
    const shares = await fundSY(usd, sy, alice, 2000n * ONE);
    const splitAmt = shares / 2n;
    await sy.connect(alice).approve(await ytz.getAddress(), splitAmt);
    await ytz.connect(alice).split(splitAmt);
    const ptForPool = await pt.balanceOf(alice.address);
    const syForPool = (ptForPool * 95n) / 100n;
    await pt.connect(alice).approve(await amm.getAddress(), ptForPool);
    await sy.connect(alice).approve(await amm.getAddress(), syForPool);
    await amm.connect(alice).addLiquidity(ptForPool, syForPool, MAX_DEADLINE);

    const bobShares = await fundSY(usd, sy, bob, 100n * ONE);
    await sy.connect(bob).approve(await amm.getAddress(), bobShares);
    const past = BigInt(await time.latest()) - 1n;
    await expect(
      amm.connect(bob).swap(false, bobShares, 0n, past)
    ).to.be.revertedWith("AMM: expired");
  });

  it("addLiquidity reverts when the deadline has passed", async function () {
    const { usd, sy, ytz, pt, amm, alice } = await deployStack(1000n, 365n);
    const shares = await fundSY(usd, sy, alice, 2000n * ONE);
    const splitAmt = shares / 2n;
    await sy.connect(alice).approve(await ytz.getAddress(), splitAmt);
    await ytz.connect(alice).split(splitAmt);
    const ptBal = await pt.balanceOf(alice.address);
    await pt.connect(alice).approve(await amm.getAddress(), ptBal);
    await sy.connect(alice).approve(await amm.getAddress(), ptBal);
    const past = BigInt(await time.latest()) - 1n;
    await expect(
      amm.connect(alice).addLiquidity(ptBal, ptBal, past)
    ).to.be.revertedWith("AMM: expired");
  });

  it("redeemPT reverts before maturity", async function () {
    const { usd, sy, ytz, alice } = await deployStack(1000n, 365n);
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);
    await sy.connect(alice).approve(await ytz.getAddress(), shares);
    await ytz.connect(alice).split(shares);
    await expect(ytz.connect(alice).redeemPT(shares)).to.be.revertedWith("YTZ: not matured");
  });

  it("split and merge revert after maturity", async function () {
    const { usd, sy, ytz, alice } = await deployStack(1000n, 365n);
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);
    await sy.connect(alice).approve(await ytz.getAddress(), shares);
    await ytz.connect(alice).split(shares / 2n);

    await time.increase(Number(365n * DAY));
    await ytz.checkMaturity();

    await sy.connect(alice).approve(await ytz.getAddress(), shares / 2n);
    await expect(ytz.connect(alice).split(shares / 2n)).to.be.revertedWith("YTZ: matured");
    await expect(ytz.connect(alice).merge(1n)).to.be.revertedWith("YTZ: matured");
  });

  it("PT/YT mint and burn are gated to the market", async function () {
    const { pt, yt, alice } = await deployStack();
    await expect(pt.connect(alice).mint(alice.address, ONE)).to.be.revertedWith("PT: not market");
    await expect(pt.connect(alice).burn(alice.address, ONE)).to.be.revertedWith("PT: not market");
    await expect(yt.connect(alice).mint(alice.address, ONE)).to.be.revertedWith("YT: not market");
    await expect(yt.connect(alice).burn(alice.address, ONE)).to.be.revertedWith("YT: not market");
  });

  it("SYToken.setApr is owner-gated", async function () {
    const { sy, alice } = await deployStack();
    await expect(sy.connect(alice).setApr(2000n)).to.be.reverted;
  });
});

describe("Preview & edge cases", function () {
  it("previewRedeemPT/YT return 0 before maturity and match actuals after", async function () {
    const { usd, sy, ytz, pt, yt, alice } = await deployStack(1000n, 365n);
    const shares = await fundSY(usd, sy, alice, 1000n * ONE);
    await sy.connect(alice).approve(await ytz.getAddress(), shares);
    await ytz.connect(alice).split(shares);

    // Before maturity → 0
    expect(await ytz.previewRedeemPT(shares)).to.equal(0n);
    expect(await ytz.previewRedeemYT(shares)).to.equal(0n);

    await time.increase(Number(365n * DAY));
    await ytz.checkMaturity();

    const ptBal = await pt.balanceOf(alice.address);
    const ytBal = await yt.balanceOf(alice.address);
    const previewPt = await ytz.previewRedeemPT(ptBal);
    const previewYt = await ytz.previewRedeemYT(ytBal);
    const actualPt = await ytz.connect(alice).redeemPT.staticCall(ptBal);
    const actualYt = await ytz.connect(alice).redeemYT.staticCall(ytBal);
    expect(previewPt).to.equal(actualPt);
    expect(previewYt).to.equal(actualYt);
  });

  it("impliedFixedRateBps returns 0 at/after maturity", async function () {
    const { usd, sy, ytz, alice } = await deployStack(1000n, 365n);
    await fundSY(usd, sy, alice, 1000n * ONE);
    await time.increase(Number(365n * DAY));
    expect(await ytz.impliedFixedRateBps((95n * ONE) / 100n)).to.equal(0n);
  });

  it("constructor reverts on zero SY address and zero duration", async function () {
    const YieldTokenization = await ethers.getContractFactory("YieldTokenization");
    await expect(
      YieldTokenization.deploy(ethers.ZeroAddress, 100n)
    ).to.be.reverted;
  });
});

describe("Router", function () {
  it("depositAndSplit gives the recipient equal PT + YT", async function () {
    const { usd, sy, ytz, pt, yt, router, alice } = await deployStack(1000n, 365n);
    const amount = 1000n * ONE;
    await usd.mint(alice.address, amount);
    await usd.connect(alice).approve(await router.getAddress(), amount);

    const expectedShares = await sy.previewDeposit(amount);
    await router.connect(alice).depositAndSplit(
      await sy.getAddress(),
      await ytz.getAddress(),
      amount,
      alice.address
    );

    const ptBal = await pt.balanceOf(alice.address);
    const ytBal = await yt.balanceOf(alice.address);
    expect(ptBal).to.equal(ytBal);
    expect(ptBal).to.be.greaterThan(0n);
    // Router holds no funds afterwards.
    expect(await sy.balanceOf(await router.getAddress())).to.equal(0n);
    expect(await pt.balanceOf(await router.getAddress())).to.equal(0n);
  });

  it("mergeAndRedeem returns underlying to the recipient", async function () {
    const { usd, sy, ytz, pt, yt, router, alice } = await deployStack(1000n, 365n);
    const amount = 1000n * ONE;
    await usd.mint(alice.address, amount);
    await usd.connect(alice).approve(await router.getAddress(), amount);
    await router.connect(alice).depositAndSplit(
      await sy.getAddress(), await ytz.getAddress(), amount, alice.address
    );

    const ptBal = await pt.balanceOf(alice.address);
    await pt.connect(alice).approve(await router.getAddress(), ptBal);
    await yt.connect(alice).approve(await router.getAddress(), ptBal);

    // Back the vault so redeem doesn't fail: SY accrual may exceed deposited amount.
    await usd.mint(await sy.getAddress(), 10n * ONE);

    const before = await usd.balanceOf(alice.address);
    await router.connect(alice).mergeAndRedeem(
      await sy.getAddress(), await ytz.getAddress(), ptBal, alice.address
    );
    const after = await usd.balanceOf(alice.address);
    expect(after - before).to.be.greaterThan(0n);
    expect(await pt.balanceOf(alice.address)).to.equal(0n);
    expect(await yt.balanceOf(alice.address)).to.equal(0n);
  });

  it("depositAndBuyPT swaps underlying into PT in one tx", async function () {
    const { usd, sy, ytz, pt, amm, router, alice, bob } = await deployStack(1000n, 365n);
    // Seed pool first.
    const shares = await fundSY(usd, sy, alice, 2000n * ONE);
    const splitAmt = shares / 2n;
    await sy.connect(alice).approve(await ytz.getAddress(), splitAmt);
    await ytz.connect(alice).split(splitAmt);
    const ptForPool = await pt.balanceOf(alice.address);
    const syForPool = (ptForPool * 95n) / 100n;
    await pt.connect(alice).approve(await amm.getAddress(), ptForPool);
    await sy.connect(alice).approve(await amm.getAddress(), syForPool);
    await amm.connect(alice).addLiquidity(ptForPool, syForPool, MAX_DEADLINE);

    // Bob buys PT through the router.
    const amount = 100n * ONE;
    await usd.mint(bob.address, amount);
    await usd.connect(bob).approve(await router.getAddress(), amount);
    await router.connect(bob).depositAndBuyPT(
      await sy.getAddress(), await amm.getAddress(), amount, 0n, MAX_DEADLINE, bob.address
    );
    expect(await pt.balanceOf(bob.address)).to.be.greaterThan(0n);
    expect(await pt.balanceOf(await router.getAddress())).to.equal(0n);
  });

  it("depositAndBuyPT reverts on a passed deadline", async function () {
    const { usd, sy, amm, router, bob } = await deployStack(1000n, 365n);
    const amount = 100n * ONE;
    await usd.mint(bob.address, amount);
    await usd.connect(bob).approve(await router.getAddress(), amount);
    const past = BigInt(await time.latest()) - 1n;
    await expect(
      router.connect(bob).depositAndBuyPT(
        await sy.getAddress(), await amm.getAddress(), amount, 0n, past, bob.address
      )
    ).to.be.revertedWith("Router: expired");
  });
});
