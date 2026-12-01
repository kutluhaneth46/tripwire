// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { AbstractReactive } from "@reactive/src/base/AbstractReactive.sol";
import { ITripwireVaultEvents, TripwireTypes } from "./interfaces/ITripwireEvents.sol";
import { TripwireVault } from "./TripwireVault.sol";

/// @title Tripwire
/// @notice One kill switch for an agent's vaults on every chain, running as a reactive contract on Reactive Network.
/// @dev Subscribes to every vault it guards. It keeps the state no single chain can see (spend across all chains in a
///      rolling window, payment bursts across chains, invoice refs paid on more than one chain, one payee allowlist)
///      and, when a rule breaks or the owner panics anywhere, sends a callback that freezes every vault.
///      Vault acknowledgements come back as events, so containment of each chain is recorded here too.
contract Tripwire is AbstractReactive {
    // ------------------------------------------------------------------ types

    struct VaultInfo {
        uint256 chainId;
        address vault;
        bool frozen;
        uint64 frozenAt;
    }

    struct Rules {
        uint128 budget; // max total spend across all chains inside `window`, token units
        uint32 window; // rolling window in seconds, multiple of BUCKETS
        uint8 burstMax; // max payments across chains inside `burstWindow`
        uint32 burstWindow; // seconds
        bool allowlistOn;
        bool doublePayOn;
    }

    struct Bucket {
        uint64 epoch;
        uint192 sum;
    }

    // -------------------------------------------------------------- constants

    uint256 public constant BUCKETS = 12;
    uint256 public constant RING = 8;
    uint256 public constant MAX_VAULTS = 8;
    uint64 public constant TRIP_GAS = 400_000;
    uint64 public constant RELEASE_GAS = 200_000;

    uint256 internal constant PAYMENT_TOPIC = uint256(keccak256("Payment(uint256,address,bytes32,uint256,address)"));
    uint256 internal constant PANIC_TOPIC = uint256(keccak256("PanicRequested(address,uint256)"));
    uint256 internal constant REARM_REQUEST_TOPIC = uint256(keccak256("RearmRequested(uint256,address)"));
    uint256 internal constant FROZEN_TOPIC = uint256(keccak256("Frozen(uint256,uint8,uint256,uint256,uint256)"));
    uint256 internal constant REARMED_TOPIC = uint256(keccak256("Rearmed(uint256,bool)"));

    // ------------------------------------------------------------------ errors

    error NotOwner();
    error TooManyVaults();
    error VaultExists(uint256 chainId, address vault);
    error BadRules();
    error ZeroAddress();

    // ------------------------------------------------------------------ events

    event VaultAdded(uint256 indexed chainId, address indexed vault, uint256 index);
    event RulesChanged(uint128 budget, uint32 window, uint8 burstMax, uint32 burstWindow, bool allowlistOn, bool doublePayOn);
    event PayeeAllowed(address indexed payee, bool allowed);
    event PaymentSeen(
        uint256 indexed chainId,
        address indexed vault,
        address indexed to,
        uint256 amount,
        bytes32 ref,
        uint256 windowSpent,
        uint256 burstCount,
        uint256 originTx
    );
    event TripwireFired(uint256 indexed incident, uint8 indexed reason, uint256 chainId, uint256 originTx, uint256 detail);
    event FreezeSent(uint256 indexed incident, uint256 indexed chainId, address indexed vault);
    event FreezeConfirmed(uint256 indexed incident, uint256 indexed chainId, address indexed vault, uint256 confirmTx, uint256 elapsed);
    event RearmStarted(uint256 indexed incident, uint256 chainId, uint256 originTx);
    event ReleaseSent(uint256 indexed incident, uint256 indexed chainId, address indexed vault);
    event ReleaseConfirmed(uint256 indexed incident, uint256 indexed chainId, address indexed vault, uint256 confirmTx);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ------------------------------------------------------------------- state

    address public owner;
    Rules public rules;

    VaultInfo[] internal _vaults;
    mapping(bytes32 key => uint256 indexPlusOne) internal _vaultIndex;

    mapping(address payee => bool) public allowed;
    /// @notice First chain an invoice ref was paid on, plus one. Zero means never seen.
    mapping(bytes32 ref => uint256 chainPlusOne) public refChain;

    Bucket[BUCKETS] internal _buckets;
    uint256 internal _ring; // RING packed uint32 timestamps
    uint256 internal _ringHead;

    bool public tripped;
    uint256 public incident;
    uint8 public tripReason;
    uint64 public trippedAt;
    uint256 public paymentsSeen;
    uint256 public volumeSeen;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address owner_, Rules memory rules_) payable {
        if (owner_ == address(0)) revert ZeroAddress();
        owner = owner_;
        _setRules(rules_);
        emit OwnershipTransferred(address(0), owner_);
    }

    // ------------------------------------------------------------------- owner

    /// @notice Starts guarding a vault: subscribes to its payments, panics, rearm requests and acknowledgements.
    function addVault(uint256 chainId, address vault) external onlyOwner {
        if (vault == address(0)) revert ZeroAddress();
        if (_vaults.length >= MAX_VAULTS) revert TooManyVaults();
        bytes32 key = _key(chainId, vault);
        if (_vaultIndex[key] != 0) revert VaultExists(chainId, vault);
        _vaults.push(VaultInfo({ chainId: chainId, vault: vault, frozen: false, frozenAt: 0 }));
        _vaultIndex[key] = _vaults.length;
        uint256[5] memory topics = [PAYMENT_TOPIC, PANIC_TOPIC, REARM_REQUEST_TOPIC, FROZEN_TOPIC, REARMED_TOPIC];
        for (uint256 i; i < topics.length; ++i) {
            SYSTEM.subscribe(chainId, vault, topics[i], REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
        }
        emit VaultAdded(chainId, vault, _vaults.length - 1);
    }

    function setRules(Rules calldata rules_) external onlyOwner {
        _setRules(rules_);
    }

    function setAllowed(address[] calldata payees, bool ok) external onlyOwner {
        for (uint256 i; i < payees.length; ++i) {
            allowed[payees[i]] = ok;
            emit PayeeAllowed(payees[i], ok);
        }
    }

    /// @notice Fires the tripwire from Reactive Network directly.
    function ownerFire() external onlyOwner {
        if (!tripped) _fire(TripwireTypes.REASON_MANUAL, block.chainid, 0, 0);
    }

    /// @notice Rearms from Reactive Network directly.
    function ownerRearm() external onlyOwner {
        _rearm(block.chainid, 0);
    }

    function transferOwnership(address owner_) external onlyOwner {
        if (owner_ == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, owner_);
        owner = owner_;
    }

    /// @notice Settles debt with the balance held here.
    function coverDebt() external {
        _coverDebt();
    }

    function withdraw(address payable to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        _pay(to, amount);
    }

    // ------------------------------------------------------------------- react

    /// @inheritdoc IReactive
    function react(LogRecord calldata log_) external onlySystem {
        uint256 idx = _vaultIndex[_key(log_.chainId, log_.contractAddress)];
        if (idx == 0) return;
        VaultInfo storage v = _vaults[idx - 1];
        uint256 t0 = log_.topic0;

        if (t0 == PAYMENT_TOPIC && log_.opCode == 4) {
            (uint256 amount,) = abi.decode(log_.data, (uint256, address));
            _onPayment(v, address(uint160(log_.topic2)), bytes32(log_.topic3), amount, log_.txHash);
        } else if (t0 == PANIC_TOPIC) {
            if (!tripped) _fire(TripwireTypes.REASON_PANIC, v.chainId, log_.txHash, 0);
        } else if (t0 == FROZEN_TOPIC && log_.opCode == 3) {
            uint256 inc = log_.topic1;
            if (tripped && inc == incident && inc != 0 && !v.frozen) {
                v.frozen = true;
                v.frozenAt = uint64(block.timestamp);
                emit FreezeConfirmed(inc, v.chainId, v.vault, log_.txHash, block.timestamp - trippedAt);
            }
        } else if (t0 == REARM_REQUEST_TOPIC) {
            _rearm(v.chainId, log_.txHash);
        } else if (t0 == REARMED_TOPIC) {
            v.frozen = false;
            emit ReleaseConfirmed(log_.topic1, v.chainId, v.vault, log_.txHash);
        }
    }

    // ---------------------------------------------------------------- internal

    function _onPayment(VaultInfo storage v, address to, bytes32 ref, uint256 amount, uint256 txHash) internal {
        unchecked {
            ++paymentsSeen;
        }
        volumeSeen += amount;
        uint256 spent = _addToWindow(amount);
        uint256 burst = _pushBurst();
        bool doublePaid;
        if (ref != bytes32(0)) {
            uint256 seen = refChain[ref];
            if (seen == 0) refChain[ref] = v.chainId + 1;
            else doublePaid = true;
        }
        emit PaymentSeen(v.chainId, v.vault, to, amount, ref, spent, burst, txHash);
        if (tripped) return;

        Rules memory r = rules;
        if (r.allowlistOn && !allowed[to]) {
            _fire(TripwireTypes.REASON_UNLISTED_PAYEE, v.chainId, txHash, uint256(uint160(to)));
        } else if (r.doublePayOn && doublePaid) {
            _fire(TripwireTypes.REASON_DOUBLE_PAY, v.chainId, txHash, uint256(ref));
        } else if (spent > r.budget) {
            _fire(TripwireTypes.REASON_GLOBAL_BUDGET, v.chainId, txHash, spent);
        } else if (burst > r.burstMax) {
            _fire(TripwireTypes.REASON_BURST, v.chainId, txHash, burst);
        }
    }

    function _fire(uint8 reason, uint256 chainId, uint256 originTx, uint256 detail) internal {
        tripped = true;
        uint256 inc = ++incident;
        tripReason = reason;
        trippedAt = uint64(block.timestamp);
        emit TripwireFired(inc, reason, chainId, originTx, detail);
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            VaultInfo storage v = _vaults[i];
            v.frozen = false;
            SYSTEM.requestCallbackV_1_0(
                ISystemContract.CallbackConfiguration_V_1_0({
                    chainId: v.chainId,
                    recipient: v.vault,
                    gasLimit: TRIP_GAS,
                    payload: abi.encodeCall(TripwireVault.trip, (address(0), inc, reason, chainId, originTx))
                })
            );
            emit FreezeSent(inc, v.chainId, v.vault);
        }
    }

    function _rearm(uint256 chainId, uint256 originTx) internal {
        if (!tripped) return;
        tripped = false;
        uint256 inc = incident;
        delete _buckets;
        _ring = 0;
        _ringHead = 0;
        emit RearmStarted(inc, chainId, originTx);
        uint256 n = _vaults.length;
        for (uint256 i; i < n; ++i) {
            VaultInfo storage v = _vaults[i];
            SYSTEM.requestCallbackV_1_0(
                ISystemContract.CallbackConfiguration_V_1_0({
                    chainId: v.chainId,
                    recipient: v.vault,
                    gasLimit: RELEASE_GAS,
                    payload: abi.encodeCall(TripwireVault.release, (address(0), inc))
                })
            );
            emit ReleaseSent(inc, v.chainId, v.vault);
        }
    }

    function _addToWindow(uint256 amount) internal returns (uint256 spent) {
        uint256 len = rules.window / BUCKETS;
        uint64 epoch = uint64(block.timestamp / len);
        Bucket storage b = _buckets[epoch % BUCKETS];
        if (b.epoch != epoch) {
            b.epoch = epoch;
            b.sum = 0;
        }
        b.sum += uint192(amount);
        return _windowSum(epoch);
    }

    function _windowSum(uint64 epoch) internal view returns (uint256 spent) {
        for (uint256 i; i < BUCKETS; ++i) {
            Bucket memory b = _buckets[i];
            if (b.sum != 0 && b.epoch + BUCKETS > epoch && b.epoch <= epoch) spent += b.sum;
        }
    }

    function _pushBurst() internal returns (uint256 count) {
        uint256 now32 = uint32(block.timestamp);
        uint256 head = _ringHead;
        uint256 shift = head * 32;
        uint256 ring = (_ring & ~(uint256(type(uint32).max) << shift)) | (now32 << shift);
        _ring = ring;
        _ringHead = (head + 1) % RING;
        return _countBurst(ring, now32);
    }

    function _countBurst(uint256 ring, uint256 now32) internal view returns (uint256 count) {
        uint256 bw = rules.burstWindow;
        for (uint256 i; i < RING; ++i) {
            uint256 ts = (ring >> (i * 32)) & type(uint32).max;
            if (ts != 0 && ts + bw > now32) ++count;
        }
    }

    function _setRules(Rules memory r) internal {
        if (
            r.window < BUCKETS || r.window % BUCKETS != 0 || r.burstMax == 0 || r.burstMax >= RING
                || r.burstWindow == 0
        ) revert BadRules();
        rules = r;
        delete _buckets;
        emit RulesChanged(r.budget, r.window, r.burstMax, r.burstWindow, r.allowlistOn, r.doublePayOn);
    }

    function _key(uint256 chainId, address vault) internal pure returns (bytes32) {
        return keccak256(abi.encode(chainId, vault));
    }

    // -------------------------------------------------------------------- views

    function vaultCount() external view returns (uint256) {
        return _vaults.length;
    }

    function vaultAt(uint256 i) external view returns (VaultInfo memory) {
        return _vaults[i];
    }

    function vaults() external view returns (VaultInfo[] memory) {
        return _vaults;
    }

    /// @notice Total spent across all chains inside the rolling window, as of now.
    function windowSpent() external view returns (uint256) {
        return _windowSum(uint64(block.timestamp / (rules.window / BUCKETS)));
    }

    /// @notice Payments across all chains inside the burst window, as of now.
    function burstCount() external view returns (uint256) {
        return _countBurst(_ring, uint32(block.timestamp));
    }
}
