// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { ITripwireVaultEvents, TripwireTypes } from "./interfaces/ITripwireEvents.sol";

/// @title TripwireVault
/// @notice A spending vault for one payment agent on one chain.
/// @dev The vault only enforces what it can see locally: a per payment cap and single use invoice refs.
///      Everything that needs a view across chains lives in the Tripwire reactive contract on Reactive Network,
///      which freezes and releases this vault through authenticated callbacks.
///      The owner can always withdraw, panic, and release locally, so a stalled network never locks funds.
contract TripwireVault is AbstractCallback, ReentrancyGuard, ITripwireVaultEvents {
    using SafeERC20 for IERC20;

    error NotOwner();
    error NotAgent();
    error VaultFrozen(uint256 incident);
    error ZeroAmount();
    error OverCap(uint256 amount, uint256 cap);
    error EmptyRef();
    error RefAlreadyPaid(bytes32 ref);
    error ZeroAddress();

    event AgentChanged(address indexed agent);
    event CapChanged(uint256 cap);
    event SafeChanged(address indexed safe, bool evacuateOnTrip);
    event Withdrawn(address indexed to, uint256 amount);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    IERC20 public immutable token;

    address public owner;
    address public agent;
    address public safe;
    bool public evacuateOnTrip;
    uint256 public cap;

    bool public frozen;
    /// @notice Incident that froze the vault. Zero means a local panic that Reactive has not numbered yet.
    uint256 public incident;
    /// @notice Number of payments made so far, also the `seq` of the next payment.
    uint256 public seq;
    uint256 public totalPaid;

    mapping(bytes32 ref => bool) public refPaid;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @param callbackProxy_ Reactive callback proxy on this chain.
    /// @param tripwire_ Tripwire reactive contract on Reactive Network allowed to drive callbacks.
    constructor(
        IPayable callbackProxy_,
        address tripwire_,
        IERC20 token_,
        address owner_,
        address agent_,
        uint256 cap_,
        address safe_,
        bool evacuateOnTrip_
    ) payable AbstractCallback(callbackProxy_, tripwire_) {
        if (address(token_) == address(0) || owner_ == address(0) || agent_ == address(0) || safe_ == address(0)) {
            revert ZeroAddress();
        }
        token = token_;
        owner = owner_;
        agent = agent_;
        cap = cap_;
        safe = safe_;
        evacuateOnTrip = evacuateOnTrip_;
        emit OwnershipTransferred(address(0), owner_);
        emit AgentChanged(agent_);
        emit CapChanged(cap_);
        emit SafeChanged(safe_, evacuateOnTrip_);
    }

    // ---------------------------------------------------------------- agent

    /// @notice Pays an invoice. Reverts while frozen, above the cap, or for a ref already paid here.
    function pay(address to, uint256 amount, bytes32 ref) external nonReentrant {
        if (msg.sender != agent) revert NotAgent();
        if (frozen) revert VaultFrozen(incident);
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (amount > cap) revert OverCap(amount, cap);
        if (ref == bytes32(0)) revert EmptyRef();
        if (refPaid[ref]) revert RefAlreadyPaid(ref);

        refPaid[ref] = true;
        uint256 s = seq++;
        totalPaid += amount;
        token.safeTransfer(to, amount);
        emit Payment(s, to, ref, amount, msg.sender);
    }

    // ------------------------------------------------------------ callbacks

    /// @notice Freezes the vault. Called by Reactive Network when the Tripwire fires anywhere.
    /// @param rvm Overwritten by the network with the reactive contract that requested the callback.
    function trip(address rvm, uint256 incident_, uint8 reason, uint256 originChainId, uint256 originTx)
        external
        nonReentrant
        onlyServiceProvider
        onlyCallbackSender(rvm)
    {
        if (frozen && incident == incident_) return;
        frozen = true;
        incident = incident_;
        uint256 evacuated;
        if (evacuateOnTrip) {
            evacuated = token.balanceOf(address(this));
            if (evacuated > 0) token.safeTransfer(safe, evacuated);
        }
        emit Frozen(incident_, reason, originChainId, originTx, evacuated);
    }

    /// @notice Releases the vault after the owner rearmed the Tripwire. Ignores stale incidents.
    function release(address rvm, uint256 incident_) external onlyServiceProvider onlyCallbackSender(rvm) {
        if (!frozen || incident != incident_) return;
        frozen = false;
        emit Rearmed(incident_, false);
    }

    // ---------------------------------------------------------------- owner

    /// @notice Freezes this vault now and asks Reactive to freeze every other vault.
    function panic() external onlyOwner {
        if (!frozen) {
            frozen = true;
            incident = 0;
            emit Frozen(0, TripwireTypes.REASON_PANIC, block.chainid, 0, 0);
        }
        emit PanicRequested(msg.sender, block.timestamp);
    }

    /// @notice Asks Reactive to rearm every vault for the current incident.
    function requestRearm() external onlyOwner {
        emit RearmRequested(incident, msg.sender);
    }

    /// @notice Local escape hatch: releases this vault without Reactive Network.
    function ownerRelease() external onlyOwner {
        if (!frozen) return;
        frozen = false;
        emit Rearmed(incident, true);
    }

    function withdraw(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        token.safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }

    function setAgent(address agent_) external onlyOwner {
        if (agent_ == address(0)) revert ZeroAddress();
        agent = agent_;
        emit AgentChanged(agent_);
    }

    function setCap(uint256 cap_) external onlyOwner {
        cap = cap_;
        emit CapChanged(cap_);
    }

    function setSafe(address safe_, bool evacuateOnTrip_) external onlyOwner {
        if (safe_ == address(0)) revert ZeroAddress();
        safe = safe_;
        evacuateOnTrip = evacuateOnTrip_;
        emit SafeChanged(safe_, evacuateOnTrip_);
    }

    function transferOwnership(address owner_) external onlyOwner {
        if (owner_ == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, owner_);
        owner = owner_;
    }

    /// @notice Settles callback debt with the native balance held here.
    function coverDebt() external {
        _coverDebt();
    }

    /// @notice Native balance withdrawal, for leftover callback funding.
    function withdrawNative(address payable to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        _pay(to, amount);
    }

    function balance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }
}
