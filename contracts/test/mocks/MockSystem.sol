// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";

/// @notice Stand in for the Reactive Network system contract at 0x8888...8888 in local tests.
contract MockSystem {
    struct Sub {
        uint256 chainId;
        address contract_;
        uint256 topic0;
    }

    struct Cb {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
        address requester;
    }

    Sub[] public subs;
    Cb[] internal _pending;
    mapping(address => uint256) public debtOf;

    receive() external payable { }

    function subscribe(uint256 chainId, address c, uint256 t0, uint256, uint256, uint256) external {
        subs.push(Sub(chainId, c, t0));
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external { }

    function requestCallback(ISystemContract.CallbackVersion, bytes memory config) external {
        ISystemContract.CallbackConfiguration_V_1_0 memory c =
            abi.decode(config, (ISystemContract.CallbackConfiguration_V_1_0));
        _pending.push(Cb(c.chainId, c.recipient, c.gasLimit, c.payload, msg.sender));
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 memory c) external {
        _pending.push(Cb(c.chainId, c.recipient, c.gasLimit, c.payload, msg.sender));
    }

    function debt(address c) external view returns (uint256) {
        return debtOf[c];
    }

    function setDebt(address c, uint256 d) external {
        debtOf[c] = d;
    }

    function subCount() external view returns (uint256) {
        return subs.length;
    }

    function pendingCount() external view returns (uint256) {
        return _pending.length;
    }

    /// @notice Returns and clears every callback requested so far.
    function drain() external returns (Cb[] memory out) {
        out = _pending;
        delete _pending;
    }
}
