// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @notice Stand in for a destination chain callback proxy. Injects the requesting reactive contract into the
///         first argument exactly like Reactive Network does, then calls the recipient.
contract MockProxy {
    mapping(address => uint256) public debtOf;

    receive() external payable { }

    function debt(address c) external view returns (uint256) {
        return debtOf[c];
    }

    function setDebt(address c, uint256 d) external {
        debtOf[c] = d;
    }

    function deliver(address recipient, bytes memory payload, address rvm, uint64 gasLimit)
        external
        returns (bool ok, bytes memory ret)
    {
        assembly {
            mstore(add(payload, 36), rvm)
        }
        (ok, ret) = recipient.call{ gas: gasLimit }(payload);
    }
}
