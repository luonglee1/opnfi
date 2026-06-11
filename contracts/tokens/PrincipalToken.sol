// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title PrincipalToken (PT)
/// @notice Redeemable 1:1 for the underlying asset value at maturity.
///         Trades at a discount before maturity => buying PT locks a fixed yield.
///         Mint/burn are restricted to the controlling YieldTokenization market.
contract PrincipalToken is ERC20 {
    address public immutable market;
    uint256 public immutable maturity;

    modifier onlyMarket() {
        require(msg.sender == market, "PT: not market");
        _;
    }

    constructor(string memory name_, string memory symbol_, uint256 maturity_)
        ERC20(name_, symbol_)
    {
        market = msg.sender;
        maturity = maturity_;
    }

    function mint(address to, uint256 amount) external onlyMarket {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external onlyMarket {
        _burn(from, amount);
    }
}
