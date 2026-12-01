// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

interface IPayVault {
    function pay(address to, uint256 amount, bytes32 ref) external;
    function withdraw(address to, uint256 amount) external;
}

/// @notice Token that tries to re enter the vault during transfers.
contract HostileToken is ERC20 {
    address public target;
    bytes public attack;
    bool public reentered;
    bool public reentrySucceeded;

    constructor() ERC20("Hostile", "HST") { }

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function arm(address target_, bytes calldata attack_) external {
        target = target_;
        attack = attack_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (target != address(0) && from == target && !reentered) {
            reentered = true;
            (bool ok,) = target.call(attack);
            reentrySucceeded = ok;
        }
    }
}
