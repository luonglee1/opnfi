// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title ISYToken - Standardized Yield token interface (Pendle-style SY)
/// @notice Wraps a yield-bearing position and exposes a monotonically
///         increasing exchange rate between SY shares and the underlying asset.
interface ISYToken is IERC20 {
    /// @notice The underlying asset deposited to mint SY.
    function asset() external view returns (address);

    /// @notice Underlying amount represented by 1e18 SY shares, scaled by 1e18.
    /// @dev Monotonically non-decreasing. Encodes the accrued yield.
    function exchangeRate() external view returns (uint256);

    /// @notice Deposit `assetAmount` of underlying and mint SY to `to`.
    function deposit(address to, uint256 assetAmount) external returns (uint256 shares);

    /// @notice Burn `shares` SY from caller and send underlying to `to`.
    function redeem(address to, uint256 shares) external returns (uint256 assetAmount);

    /// @notice Convert SY shares to underlying asset amount at current rate.
    function previewRedeem(uint256 shares) external view returns (uint256 assetAmount);

    /// @notice Convert underlying asset amount to SY shares at current rate.
    function previewDeposit(uint256 assetAmount) external view returns (uint256 shares);
}
