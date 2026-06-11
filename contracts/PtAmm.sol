// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PtAmm - constant-product AMM for a PT / SY pair
/// @notice Liquidity tool + trading venue for the fixed-rate market.
///         Pricing PT below SY (1:1 par at maturity) yields a positive fixed
///         rate for PT buyers. LPs earn swap fees. The LP token is this ERC20.
/// @dev Minimal x*y=k design with a configurable fee (bps). Both PT and SY are
///      18-decimals in OPNfi, so no decimal normalization is required.
contract PtAmm is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 private constant MIN_LIQUIDITY = 1e3;

    IERC20 public immutable pt;
    IERC20 public immutable sy;
    uint256 public immutable feeBps; // e.g. 30 = 0.30%

    uint256 public reservePt;
    uint256 public reserveSy;

    modifier ensure(uint256 deadline) {
        require(block.timestamp <= deadline, "AMM: expired");
        _;
    }

    event LiquidityAdded(address indexed provider, uint256 ptIn, uint256 syIn, uint256 lpMinted);
    event LiquidityRemoved(address indexed provider, uint256 ptOut, uint256 syOut, uint256 lpBurned);
    event Swap(address indexed trader, bool ptIn, uint256 amountIn, uint256 amountOut);

    constructor(address pt_, address sy_, uint256 feeBps_)
        ERC20("OPNfi PT/SY LP", "OPNfi-LP")
    {
        require(pt_ != address(0) && sy_ != address(0), "AMM: zero token");
        require(feeBps_ < 1000, "AMM: fee too high");
        pt = IERC20(pt_);
        sy = IERC20(sy_);
        feeBps = feeBps_;
    }

    function getReserves() external view returns (uint256, uint256) {
        return (reservePt, reserveSy);
    }

    function _sqrt(uint256 y) private pure returns (uint256 z) {
        if (y > 3) {
            z = y;
            uint256 x = y / 2 + 1;
            while (x < z) {
                z = x;
                x = (y / x + x) / 2;
            }
        } else if (y != 0) {
            z = 1;
        }
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }

    /// @notice Add liquidity. First provider sets the price via the ratio supplied.
    function addLiquidity(uint256 ptAmount, uint256 syAmount, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint256 lpMinted)
    {
        require(ptAmount > 0 && syAmount > 0, "AMM: zero amount");
        uint256 _supply = totalSupply();

        if (_supply == 0) {
            lpMinted = _sqrt(ptAmount * syAmount);
            require(lpMinted > MIN_LIQUIDITY, "AMM: low liquidity");
            lpMinted -= MIN_LIQUIDITY;
            _mint(address(0xdead), MIN_LIQUIDITY); // lock minimum liquidity
        } else {
            lpMinted = _min(
                (ptAmount * _supply) / reservePt,
                (syAmount * _supply) / reserveSy
            );
        }
        require(lpMinted > 0, "AMM: zero LP");

        pt.safeTransferFrom(msg.sender, address(this), ptAmount);
        sy.safeTransferFrom(msg.sender, address(this), syAmount);
        reservePt += ptAmount;
        reserveSy += syAmount;

        _mint(msg.sender, lpMinted);
        emit LiquidityAdded(msg.sender, ptAmount, syAmount, lpMinted);
    }

    /// @notice Burn LP tokens and withdraw the proportional share of reserves.
    function removeLiquidity(uint256 lpAmount)
        external
        nonReentrant
        returns (uint256 ptOut, uint256 syOut)
    {
        require(lpAmount > 0, "AMM: zero LP");
        uint256 _supply = totalSupply();
        ptOut = (lpAmount * reservePt) / _supply;
        syOut = (lpAmount * reserveSy) / _supply;
        require(ptOut > 0 && syOut > 0, "AMM: zero out");

        _burn(msg.sender, lpAmount);
        reservePt -= ptOut;
        reserveSy -= syOut;
        pt.safeTransfer(msg.sender, ptOut);
        sy.safeTransfer(msg.sender, syOut);
        emit LiquidityRemoved(msg.sender, ptOut, syOut, lpAmount);
    }

    function _amountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut)
        internal
        view
        returns (uint256)
    {
        uint256 amountInWithFee = amountIn * (10_000 - feeBps);
        uint256 numerator = amountInWithFee * reserveOut;
        uint256 denominator = reserveIn * 10_000 + amountInWithFee;
        return numerator / denominator;
    }

    /// @notice Quote output for a given input without mutating state.
    function quote(bool ptIn, uint256 amountIn) external view returns (uint256) {
        if (ptIn) return _amountOut(amountIn, reservePt, reserveSy);
        return _amountOut(amountIn, reserveSy, reservePt);
    }

    /// @notice Swap PT->SY or SY->PT. `minOut` guards against slippage.
    function swap(bool ptIn, uint256 amountIn, uint256 minOut, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint256 amountOut)
    {
        require(amountIn > 0, "AMM: zero in");
        if (ptIn) {
            amountOut = _amountOut(amountIn, reservePt, reserveSy);
            require(amountOut >= minOut, "AMM: slippage");
            pt.safeTransferFrom(msg.sender, address(this), amountIn);
            sy.safeTransfer(msg.sender, amountOut);
            reservePt += amountIn;
            reserveSy -= amountOut;
        } else {
            amountOut = _amountOut(amountIn, reserveSy, reservePt);
            require(amountOut >= minOut, "AMM: slippage");
            sy.safeTransferFrom(msg.sender, address(this), amountIn);
            pt.safeTransfer(msg.sender, amountOut);
            reserveSy += amountIn;
            reservePt -= amountOut;
        }
        emit Swap(msg.sender, ptIn, amountIn, amountOut);
    }
}
