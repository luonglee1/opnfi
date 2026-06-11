// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./interfaces/ISYToken.sol";
import "./YieldTokenization.sol";
import "./PtAmm.sol";

/// @title Router - single-transaction entry points for OPNfi
/// @notice Stateless (holds no funds). Wraps multi-step flows into one tx.
///         Users must approve the Router to spend their tokens before calling.
contract Router is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ─────────────────────────────────────────────────────────────────────────
    // Events
    // ─────────────────────────────────────────────────────────────────────────

    event DepositAndSplit(
        address indexed user,
        address indexed sy,
        address indexed ytz,
        uint256 assetIn,
        uint256 ptYtOut
    );
    event MergeAndRedeem(
        address indexed user,
        address indexed sy,
        address indexed ytz,
        uint256 ptYtIn,
        uint256 assetOut
    );
    event DepositAndBuyPT(
        address indexed user,
        address indexed sy,
        address indexed amm,
        uint256 assetIn,
        uint256 ptOut
    );
    event DepositAndAddLiquidity(
        address indexed user,
        address indexed amm,
        uint256 assetIn,
        uint256 ptIn,
        uint256 lpOut
    );

    // ─────────────────────────────────────────────────────────────────────────
    // Modifiers
    // ─────────────────────────────────────────────────────────────────────────

    modifier ensure(uint256 deadline) {
        require(block.timestamp <= deadline, "Router: expired");
        _;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Core flows
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Deposit underlying → SY → split into PT + YT — all in one tx.
    /// @param sy       Address of the SYToken contract.
    /// @param ytz      Address of the YieldTokenization contract.
    /// @param assetAmount Amount of underlying asset to deposit.
    /// @param recipient Address that receives the PT and YT.
    /// @return ptYtOut Amount of PT (and YT) minted; both are equal.
    function depositAndSplit(
        address sy,
        address ytz,
        uint256 assetAmount,
        address recipient
    ) external nonReentrant returns (uint256 ptYtOut) {
        require(assetAmount > 0, "Router: zero amount");
        require(recipient != address(0), "Router: zero recipient");

        ISYToken syToken = ISYToken(sy);
        IERC20 underlying = IERC20(syToken.asset());

        // 1. Pull underlying from caller
        underlying.safeTransferFrom(msg.sender, address(this), assetAmount);

        // 2. Deposit underlying → SY (shares go to this contract)
        underlying.forceApprove(sy, assetAmount);
        uint256 syShares = syToken.deposit(address(this), assetAmount);

        // 3. Split SY → PT + YT (tokens go to recipient)
        IERC20(sy).forceApprove(ytz, syShares);
        YieldTokenization(ytz).split(syShares);

        // 4. Forward PT and YT to recipient (split minted to this contract)
        address pt = address(YieldTokenization(ytz).PT());
        address yt = address(YieldTokenization(ytz).YT());
        ptYtOut = IERC20(pt).balanceOf(address(this));
        IERC20(pt).safeTransfer(recipient, ptYtOut);
        IERC20(yt).safeTransfer(recipient, IERC20(yt).balanceOf(address(this)));

        emit DepositAndSplit(msg.sender, sy, ytz, assetAmount, ptYtOut);
    }

    /// @notice Merge PT + YT → SY → redeem underlying — all in one tx (before maturity).
    /// @param sy       Address of the SYToken contract.
    /// @param ytz      Address of the YieldTokenization contract.
    /// @param amount   Amount of PT (and YT) to merge; caller must hold equal amounts.
    /// @param recipient Address that receives the underlying asset.
    /// @return assetOut Amount of underlying asset returned.
    function mergeAndRedeem(
        address sy,
        address ytz,
        uint256 amount,
        address recipient
    ) external nonReentrant returns (uint256 assetOut) {
        require(amount > 0, "Router: zero amount");
        require(recipient != address(0), "Router: zero recipient");

        YieldTokenization market = YieldTokenization(ytz);
        address pt = address(market.PT());
        address yt = address(market.YT());

        // 1. Pull PT + YT from caller
        IERC20(pt).safeTransferFrom(msg.sender, address(this), amount);
        IERC20(yt).safeTransferFrom(msg.sender, address(this), amount);

        // 2. Merge PT + YT → SY (goes to this contract)
        IERC20(pt).forceApprove(ytz, amount);
        IERC20(yt).forceApprove(ytz, amount);
        market.merge(amount);

        // 3. Redeem SY → underlying
        uint256 syBal = IERC20(sy).balanceOf(address(this));
        assetOut = ISYToken(sy).redeem(recipient, syBal);

        emit MergeAndRedeem(msg.sender, sy, ytz, amount, assetOut);
    }

    /// @notice Deposit underlying → SY → swap SY→PT on the AMM (buy fixed rate).
    /// @param sy         Address of the SYToken contract.
    /// @param amm        Address of the PtAmm contract.
    /// @param assetAmount Amount of underlying to deposit.
    /// @param minPtOut   Minimum PT out (slippage guard).
    /// @param deadline   Transaction must execute by this timestamp.
    /// @param recipient  Address that receives the PT.
    /// @return ptOut Amount of PT received.
    function depositAndBuyPT(
        address sy,
        address amm,
        uint256 assetAmount,
        uint256 minPtOut,
        uint256 deadline,
        address recipient
    ) external nonReentrant ensure(deadline) returns (uint256 ptOut) {
        require(assetAmount > 0, "Router: zero amount");
        require(recipient != address(0), "Router: zero recipient");

        ISYToken syToken = ISYToken(sy);
        IERC20 underlying = IERC20(syToken.asset());

        // 1. Pull underlying and deposit → SY
        underlying.safeTransferFrom(msg.sender, address(this), assetAmount);
        underlying.forceApprove(sy, assetAmount);
        uint256 syShares = syToken.deposit(address(this), assetAmount);

        // 2. Swap SY → PT
        IERC20(sy).forceApprove(amm, syShares);
        ptOut = PtAmm(amm).swap(false, syShares, minPtOut, deadline);

        // 3. Forward PT to recipient
        IERC20(PtAmm(amm).pt()).safeTransfer(recipient, ptOut);

        emit DepositAndBuyPT(msg.sender, sy, amm, assetAmount, ptOut);
    }

    /// @notice Deposit underlying → SY for the SY side, combine with existing PT
    ///         to add liquidity to the AMM in one tx.
    /// @param sy          Address of the SYToken contract.
    /// @param amm         Address of the PtAmm contract.
    /// @param syAssetAmount Underlying to deposit to get the SY portion.
    /// @param ptAmount    PT the caller already holds to contribute.
    /// @param deadline    Transaction must execute by this timestamp.
    /// @param recipient   Address that receives LP tokens.
    /// @return lpMinted   LP tokens received.
    function depositAndAddLiquidity(
        address sy,
        address amm,
        uint256 syAssetAmount,
        uint256 ptAmount,
        uint256 deadline,
        address recipient
    ) external nonReentrant ensure(deadline) returns (uint256 lpMinted) {
        require(syAssetAmount > 0 && ptAmount > 0, "Router: zero amount");
        require(recipient != address(0), "Router: zero recipient");

        address pt = address(PtAmm(amm).pt());
        uint256 syShares;

        // 1. Pull underlying + PT, deposit underlying → SY
        {
            IERC20 underlying = IERC20(ISYToken(sy).asset());
            underlying.safeTransferFrom(msg.sender, address(this), syAssetAmount);
            IERC20(pt).safeTransferFrom(msg.sender, address(this), ptAmount);
            underlying.forceApprove(sy, syAssetAmount);
            syShares = ISYToken(sy).deposit(address(this), syAssetAmount);
        }

        // 2. Add liquidity to AMM
        IERC20(pt).forceApprove(amm, ptAmount);
        IERC20(sy).forceApprove(amm, syShares);
        lpMinted = PtAmm(amm).addLiquidity(ptAmount, syShares, deadline);

        // 3. Forward LP to recipient; refund any unused tokens
        IERC20(amm).safeTransfer(recipient, lpMinted);
        _refund(pt, msg.sender);
        _refund(sy, msg.sender);

        emit DepositAndAddLiquidity(msg.sender, amm, syAssetAmount, ptAmount, lpMinted);
    }

    /// @dev Return any leftover balance of `token` held by this contract to `to`.
    function _refund(address token, address to) private {
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal > 0) IERC20(token).safeTransfer(to, bal);
    }
}
