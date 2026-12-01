// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title Tripwire shared definitions
/// @notice Events emitted by vaults on origin chains and the reasons a tripwire can fire.
library TripwireTypes {
    uint8 internal constant REASON_PANIC = 1;
    uint8 internal constant REASON_UNLISTED_PAYEE = 2;
    uint8 internal constant REASON_DOUBLE_PAY = 3;
    uint8 internal constant REASON_GLOBAL_BUDGET = 4;
    uint8 internal constant REASON_BURST = 5;
    uint8 internal constant REASON_MANUAL = 6;
}

/// @notice Events a TripwireVault emits. The Tripwire reactive contract subscribes to all of them.
interface ITripwireVaultEvents {
    /// @notice The agent paid `amount` to `to` for invoice `ref`.
    event Payment(uint256 indexed seq, address indexed to, bytes32 indexed ref, uint256 amount, address agent);
    /// @notice The owner pressed the panic button on this chain.
    event PanicRequested(address indexed by, uint256 at);
    /// @notice The owner asked to rearm every vault after an incident.
    event RearmRequested(uint256 indexed incident, address indexed by);
    /// @notice The vault froze in response to an incident. `evacuated` is the amount moved to the safe.
    event Frozen(uint256 indexed incident, uint8 indexed reason, uint256 originChainId, uint256 originTx, uint256 evacuated);
    /// @notice The vault is accepting agent payments again.
    event Rearmed(uint256 indexed incident, bool local);
}
