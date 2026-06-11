const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const ONE = 10n ** 18n;
const DAY = 24n * 60n * 60n;
const MAX_DEADLINE = 2n ** 48n;

async function deployV2(durationDays = 365n, ampStart = 10n, ampEnd = 2000n) {
  const [deployer, alice, bob] = await ethers.getSigners();

  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const usd = await MockERC20.deploy("Test USD", "tUSD", 18);

  const SYToken = await ethers.getContractFactory("SYToken");
  const sy = await SYToken.deploy(await usd.getAddress(), 1000n);

  const YieldTokenization = await ethers.getContractFactory("YieldTokenization");
  const ytz = await YieldTokenization.deploy(
    await sy.getAddress(),
    Number(durationDays * DAY)
  );
  const pt = await ethers.getContractAt("PrincipalToken", await ytz.PT());

  const maturity = await ytz.maturity();
  const PtAmmV2 = await ethers.getContractFactory("PtAmmV2");
  const amm = await PtAmmV2.deploy(
    await pt.getAddress(),
    await sy.getAddress(),
    30n,
    maturity,
    ampStart,
    ampEnd
  );

  return { deployer, alice, bob, usd, sy, ytz, pt, amm, maturity };
}

// Give `user` SY shares and PT by depositing underlying then splitting.
async function fundPtAndSy(usd, sy, ytz, pt, user, assetAmount) {
  await usd.mint(user.address, assetAmount);
  await usd.connect(user).approve(await sy.getAddress(), assetAmount);
  await sy.connect(user).deposit(user.address, assetAmount);
  const shares = await sy.balanceOf(user.address);
  // Split half so the user has both PT and leftover SY.
  const half = shares / 2n;
  await sy.connect(user).approve(await ytz.getAddress(), half);
  await ytz.connect(user).split(half);
}

describe("PtAmmV2 - time-decaying StableSwap curve", function () {
  it("deploys with valid params and reports a growing amplification", async function () {
    const { amm } = await deployV2(365n, 10n, 2000n);
    const a0 = await amm.amp();
    expect(a0).to.be.greaterThanOrEqual(10n);

    await time.increase(Number(182n * DAY)); // ~half the term
    const aMid = await amm.amp();
    expect(aMid).to.be.greaterThan(a0);

    await time.increase(Number(200n * DAY)); // past maturity
    expect(await amm.amp()).to.equal(2000n);
  });

  it("adds liquidity and mints LP on invariant growth", async function () {
    const { usd, sy, ytz, pt, amm, alice } = await deployV2();
    await fundPtAndSy(usd, sy, ytz, pt, alice, 2000n * ONE);

    const ptBal = await pt.balanceOf(alice.address);
    const syBal = await sy.balanceOf(alice.address);
    const ptIn = ptBal;
    const syIn = ptBal; // roughly balanced pool

    await pt.connect(alice).approve(await amm.getAddress(), ptIn);
    await sy.connect(alice).approve(await amm.getAddress(), syIn);
    const lp = await amm.connect(alice).addLiquidity.staticCall(ptIn, syIn, MAX_DEADLINE);
    expect(lp).to.be.greaterThan(0n);
    await amm.connect(alice).addLiquidity(ptIn, syIn, MAX_DEADLINE);

    const [rPt, rSy] = await amm.getReserves();
    expect(rPt).to.equal(ptIn);
    expect(rSy).to.equal(syIn);
    expect(await amm.balanceOf(alice.address)).to.equal(lp);
    expect(syBal).to.be.greaterThan(0n);
  });

  it("swaps SY->PT with tight pricing (StableSwap near 1:1)", async function () {
    const { usd, sy, ytz, pt, amm, alice, bob } = await deployV2();
    // Seed a balanced pool.
    await fundPtAndSy(usd, sy, ytz, pt, alice, 4000n * ONE);
    const ptForPool = await pt.balanceOf(alice.address);
    await pt.connect(alice).approve(await amm.getAddress(), ptForPool);
    await sy.connect(alice).approve(await amm.getAddress(), ptForPool);
    await amm.connect(alice).addLiquidity(ptForPool, ptForPool, MAX_DEADLINE);

    // Bob swaps SY -> PT.
    await usd.mint(bob.address, 100n * ONE);
    await usd.connect(bob).approve(await sy.getAddress(), 100n * ONE);
    await sy.connect(bob).deposit(bob.address, 100n * ONE);
    const bobSy = await sy.balanceOf(bob.address);

    const quoted = await amm.quote(false, bobSy);
    expect(quoted).to.be.greaterThan(0n);
    // StableSwap: for a small trade vs deep reserves, output ≈ input (within ~1%).
    expect(quoted).to.be.greaterThan((bobSy * 98n) / 100n);

    await sy.connect(bob).approve(await amm.getAddress(), bobSy);
    await amm.connect(bob).swap(false, bobSy, quoted, MAX_DEADLINE);
    expect(await pt.balanceOf(bob.address)).to.be.greaterThanOrEqual(quoted);
  });

  it("curve flattens over time: same swap yields more PT closer to maturity", async function () {
    // Two identical pools, swap at t0 vs near maturity; later swap should be tighter.
    const setup = async () => {
      const env = await deployV2(365n, 10n, 5000n);
      const { usd, sy, ytz, pt, amm, alice, bob } = env;
      await fundPtAndSy(usd, sy, ytz, pt, alice, 4000n * ONE);
      const ptForPool = await pt.balanceOf(alice.address);
      await pt.connect(alice).approve(await amm.getAddress(), ptForPool);
      await sy.connect(alice).approve(await amm.getAddress(), ptForPool);
      await amm.connect(alice).addLiquidity(ptForPool, ptForPool, MAX_DEADLINE);
      return env;
    };

    const early = await setup();
    const earlyOut = await early.amm.quote(false, 500n * ONE);

    const late = await setup();
    await time.increase(Number(360n * DAY)); // almost matured => high amp => flatter
    const lateOut = await late.amm.quote(false, 500n * ONE);

    // Closer to maturity, the flatter curve gives a better (higher) PT output.
    expect(lateOut).to.be.greaterThan(earlyOut);
  });

  it("reverts swap/addLiquidity past the deadline", async function () {
    const { usd, sy, ytz, pt, amm, alice } = await deployV2();
    await fundPtAndSy(usd, sy, ytz, pt, alice, 2000n * ONE);
    const ptBal = await pt.balanceOf(alice.address);
    await pt.connect(alice).approve(await amm.getAddress(), ptBal);
    await sy.connect(alice).approve(await amm.getAddress(), ptBal);
    const past = BigInt(await time.latest()) - 1n;
    await expect(
      amm.connect(alice).addLiquidity(ptBal, ptBal, past)
    ).to.be.revertedWith("AMM2: expired");
  });

  it("lets an LP withdraw proportional reserves", async function () {
    const { usd, sy, ytz, pt, amm, alice } = await deployV2();
    await fundPtAndSy(usd, sy, ytz, pt, alice, 2000n * ONE);
    const ptBal = await pt.balanceOf(alice.address);
    await pt.connect(alice).approve(await amm.getAddress(), ptBal);
    await sy.connect(alice).approve(await amm.getAddress(), ptBal);
    await amm.connect(alice).addLiquidity(ptBal, ptBal, MAX_DEADLINE);

    const lp = await amm.balanceOf(alice.address);
    const [ptOut, syOut] = await amm.connect(alice).removeLiquidity.staticCall(lp);
    expect(ptOut).to.be.greaterThan(0n);
    expect(syOut).to.be.greaterThan(0n);
    await amm.connect(alice).removeLiquidity(lp);
    expect(await amm.balanceOf(alice.address)).to.equal(0n);
  });

  it("rejects invalid constructor params", async function () {
    const { pt, sy, maturity } = await deployV2();
    const PtAmmV2 = await ethers.getContractFactory("PtAmmV2");
    // ampEnd < ampStart
    await expect(
      PtAmmV2.deploy(await pt.getAddress(), await sy.getAddress(), 30n, maturity, 100n, 50n)
    ).to.be.revertedWith("AMM2: bad amp");
    // fee too high
    await expect(
      PtAmmV2.deploy(await pt.getAddress(), await sy.getAddress(), 1000n, maturity, 10n, 100n)
    ).to.be.revertedWith("AMM2: fee too high");
  });
});
