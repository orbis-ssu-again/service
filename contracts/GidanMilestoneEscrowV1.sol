// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControlDefaultAdminRules} from
    "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IDojangScroll} from "./interfaces/IDojangScroll.sol";

/// @title GidanMilestoneEscrowV1
/// @notice GIWA-native milestone escrow shared by funded direct offers and Open RFPs.
/// @dev University eligibility, applications, messages, and evidence bodies stay off-chain.
contract GidanMilestoneEscrowV1 is
    AccessControlDefaultAdminRules,
    Pausable,
    ReentrancyGuard
{
    bytes32 public constant ARBITER_ROLE = keccak256("ARBITER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    uint8 public constant MAX_MILESTONES = 5;
    uint64 public constant MAX_SELECTION_PERIOD = 90 days;
    uint64 public constant MAX_AGREEMENT_DURATION = 365 days;
    uint32 public constant MAX_REVIEW_PERIOD = 30 days;
    uint32 public constant MAX_GRACE_PERIOD = 30 days;

    IDojangScroll public immutable dojangVerifier;
    bytes32 public immutable dojangAttesterId;

    uint256 public totalDeposited;
    uint256 public totalLocked;
    uint256 public totalClaimable;
    uint256 public totalWithdrawn;

    enum AgreementState {
        None,
        FundedUnassigned,
        Assigned,
        Active,
        Completed,
        Refundable,
        Refunded
    }

    enum MilestoneState {
        Pending,
        Submitted,
        RevisionRequested,
        Claimable,
        Disputed,
        Resolved
    }

    enum ClaimKind {
        DeveloperPayout,
        SponsorRefund
    }

    struct CreateEscrowParams {
        bytes32 agreementId;
        address initialDeveloper;
        bytes32 listingTermsHash;
        bytes32 agreementTermsHash;
        uint64 selectionDeadline;
        uint64 acceptanceDeadline;
    }

    struct MilestoneInput {
        uint256 amount;
        uint64 dueAt;
        uint32 gracePeriod;
        uint32 reviewPeriod;
        bytes32 acceptanceCriteriaHash;
    }

    struct Agreement {
        address sponsor;
        address developer;
        bytes32 listingTermsHash;
        bytes32 agreementTermsHash;
        uint256 totalDeposited;
        uint256 lockedAmount;
        uint64 selectionDeadline;
        uint64 acceptanceDeadline;
        uint8 milestoneCount;
        uint8 currentMilestone;
        AgreementState state;
    }

    struct Milestone {
        uint256 amount;
        uint64 dueAt;
        uint32 gracePeriod;
        uint32 reviewPeriod;
        uint64 submittedAt;
        uint32 submissionCount;
        bytes32 acceptanceCriteriaHash;
        bytes32 evidenceHash;
        bytes32 revisionReasonHash;
        bytes32 disputeEvidenceHash;
        uint8 disputeReasonCode;
        MilestoneState state;
    }

    mapping(bytes32 agreementId => Agreement agreement) private _agreements;
    mapping(bytes32 agreementId => mapping(uint8 milestoneIndex => Milestone milestone))
        private _milestones;
    mapping(address account => uint256 amount) public claimable;

    error ZeroAddress();
    error SameParty();
    error InvalidAgreementId();
    error AgreementAlreadyExists(bytes32 agreementId);
    error AgreementNotFound(bytes32 agreementId);
    error InvalidAgreementState(bytes32 agreementId, AgreementState state);
    error InvalidMilestoneState(
        bytes32 agreementId, uint8 milestoneIndex, MilestoneState state
    );
    error InvalidMilestoneCount(uint256 count);
    error InvalidMilestoneIndex(bytes32 agreementId, uint8 milestoneIndex);
    error MilestoneNotCurrent(
        bytes32 agreementId, uint8 requestedIndex, uint8 currentIndex
    );
    error InvalidHash();
    error InvalidAmount();
    error DepositMismatch(uint256 expected, uint256 received);
    error InvalidDeadline();
    error NotSponsor(bytes32 agreementId, address caller);
    error NotAssignedDeveloper(bytes32 agreementId, address caller);
    error NotAgreementParty(bytes32 agreementId, address caller);
    error SelectionDeadlinePassed(bytes32 agreementId);
    error AcceptanceDeadlinePassed(bytes32 agreementId);
    error ReviewWindowActive(uint256 claimableAt);
    error ReviewWindowExpired(uint256 claimableAt);
    error MilestoneNotOverdue(uint256 disputableAt);
    error InvalidDisputeReason();
    error InvalidResolutionTotal(uint256 expected, uint256 actual);
    error DojangVerificationRequired(address developer, bytes32 attesterId);
    error DojangVerifierUnavailable();
    error NothingToWithdraw(address account);
    error TransferFailed(address account, uint256 amount);

    event EscrowCreated(
        bytes32 indexed agreementId,
        address indexed sponsor,
        address indexed initialDeveloper,
        uint256 depositedAmount,
        uint8 milestoneCount,
        bytes32 listingTermsHash
    );
    event DeveloperAssigned(
        bytes32 indexed agreementId,
        address indexed sponsor,
        address indexed developer,
        bytes32 agreementTermsHash,
        uint64 acceptanceDeadline
    );
    event AssignmentRejected(
        bytes32 indexed agreementId, address indexed developer
    );
    event AssignmentExpired(
        bytes32 indexed agreementId, address indexed developer
    );
    event DojangVerificationChecked(
        bytes32 indexed agreementId,
        address indexed developer,
        address indexed verifier,
        bytes32 attesterId
    );
    event AgreementAccepted(
        bytes32 indexed agreementId,
        address indexed sponsor,
        address indexed developer,
        bytes32 agreementTermsHash
    );
    event AgreementCompleted(
        bytes32 indexed agreementId,
        address indexed sponsor,
        address indexed developer
    );
    event MilestoneSubmitted(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed developer,
        bytes32 evidenceHash,
        uint32 submissionCount
    );
    event RevisionRequested(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed sponsor,
        bytes32 reasonHash
    );
    event MilestoneApproved(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed sponsor,
        uint256 developerAmount
    );
    event ReviewTimeoutClaimed(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed developer,
        uint256 developerAmount
    );
    event DisputeOpened(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed opener,
        uint8 reasonCode,
        bytes32 evidenceHash
    );
    event DisputeResolved(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed arbiter,
        uint256 developerAmount,
        uint256 sponsorRefund,
        bytes32 resolutionHash
    );
    event FundsMadeClaimable(
        bytes32 indexed agreementId,
        uint8 indexed milestoneIndex,
        address indexed account,
        uint256 amount,
        ClaimKind kind
    );
    event FundsWithdrawn(
        address indexed account, address indexed caller, uint256 amount
    );
    event EscrowMarkedRefundable(
        bytes32 indexed agreementId, address indexed sponsor
    );
    event EscrowRefunded(
        bytes32 indexed agreementId, address indexed sponsor, uint256 amount
    );

    constructor(
        address initialAdmin,
        address initialArbiter,
        address initialPauser,
        address dojangVerifier_,
        bytes32 dojangAttesterId_,
        uint48 adminTransferDelay
    ) AccessControlDefaultAdminRules(adminTransferDelay, initialAdmin) {
        if (
            initialAdmin == address(0) || initialArbiter == address(0)
                || initialPauser == address(0) || dojangVerifier_ == address(0)
        ) {
            revert ZeroAddress();
        }
        if (dojangVerifier_.code.length == 0 || dojangAttesterId_ == bytes32(0)) {
            revert DojangVerifierUnavailable();
        }

        dojangVerifier = IDojangScroll(dojangVerifier_);
        dojangAttesterId = dojangAttesterId_;

        _grantRole(ARBITER_ROLE, initialArbiter);
        _grantRole(PAUSER_ROLE, initialPauser);
    }

    function createEscrow(
        CreateEscrowParams calldata params,
        MilestoneInput[] calldata milestoneInputs
    ) external payable whenNotPaused {
        if (params.agreementId == bytes32(0)) revert InvalidAgreementId();
        if (params.listingTermsHash == bytes32(0)) revert InvalidHash();
        if (
            params.agreementId
                != deriveAgreementId(msg.sender, params.listingTermsHash)
        ) {
            revert InvalidAgreementId();
        }
        if (_agreements[params.agreementId].state != AgreementState.None) {
            revert AgreementAlreadyExists(params.agreementId);
        }

        uint256 milestoneCount = milestoneInputs.length;
        if (milestoneCount == 0 || milestoneCount > MAX_MILESTONES) {
            revert InvalidMilestoneCount(milestoneCount);
        }

        _validateSelectionDeadline(params.selectionDeadline);

        if (params.initialDeveloper == address(0)) {
            if (
                params.agreementTermsHash != bytes32(0)
                    || params.acceptanceDeadline != 0
            ) {
                revert InvalidDeadline();
            }
        } else {
            if (params.initialDeveloper == msg.sender) revert SameParty();
            if (params.agreementTermsHash == bytes32(0)) revert InvalidHash();
            _validateAcceptanceDeadline(
                params.acceptanceDeadline, params.selectionDeadline
            );
        }

        uint256 expectedDeposit;
        uint64 previousDueAt = params.selectionDeadline;

        for (uint8 i = 0; i < milestoneCount; ++i) {
            MilestoneInput calldata input = milestoneInputs[i];
            if (input.amount == 0) revert InvalidAmount();
            if (input.acceptanceCriteriaHash == bytes32(0)) revert InvalidHash();
            if (
                input.dueAt <= previousDueAt
                    || input.dueAt > block.timestamp + MAX_AGREEMENT_DURATION
                    || input.reviewPeriod == 0
                    || input.reviewPeriod > MAX_REVIEW_PERIOD
                    || input.gracePeriod > MAX_GRACE_PERIOD
            ) {
                revert InvalidDeadline();
            }

            _milestones[params.agreementId][i] = Milestone({
                amount: input.amount,
                dueAt: input.dueAt,
                gracePeriod: input.gracePeriod,
                reviewPeriod: input.reviewPeriod,
                submittedAt: 0,
                submissionCount: 0,
                acceptanceCriteriaHash: input.acceptanceCriteriaHash,
                evidenceHash: bytes32(0),
                revisionReasonHash: bytes32(0),
                disputeEvidenceHash: bytes32(0),
                disputeReasonCode: 0,
                state: MilestoneState.Pending
            });

            expectedDeposit += input.amount;
            previousDueAt = input.dueAt;
        }

        if (msg.value != expectedDeposit) {
            revert DepositMismatch(expectedDeposit, msg.value);
        }

        AgreementState initialState = params.initialDeveloper == address(0)
            ? AgreementState.FundedUnassigned
            : AgreementState.Assigned;

        _agreements[params.agreementId] = Agreement({
            sponsor: msg.sender,
            developer: params.initialDeveloper,
            listingTermsHash: params.listingTermsHash,
            agreementTermsHash: params.agreementTermsHash,
            totalDeposited: msg.value,
            lockedAmount: msg.value,
            selectionDeadline: params.selectionDeadline,
            acceptanceDeadline: params.acceptanceDeadline,
            milestoneCount: uint8(milestoneCount),
            currentMilestone: 0,
            state: initialState
        });

        totalDeposited += msg.value;
        totalLocked += msg.value;

        emit EscrowCreated(
            params.agreementId,
            msg.sender,
            params.initialDeveloper,
            msg.value,
            uint8(milestoneCount),
            params.listingTermsHash
        );

        if (params.initialDeveloper != address(0)) {
            emit DeveloperAssigned(
                params.agreementId,
                msg.sender,
                params.initialDeveloper,
                params.agreementTermsHash,
                params.acceptanceDeadline
            );
        }
    }

    function assignDeveloper(
        bytes32 agreementId,
        address developer,
        bytes32 agreementTermsHash,
        uint64 acceptanceDeadline
    ) external whenNotPaused {
        Agreement storage agreement = _requireAgreement(agreementId);
        _requireSponsor(agreementId, agreement);

        if (agreement.state != AgreementState.FundedUnassigned) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }
        if (block.timestamp > agreement.selectionDeadline) {
            revert SelectionDeadlinePassed(agreementId);
        }
        if (developer == address(0)) revert ZeroAddress();
        if (developer == agreement.sponsor) revert SameParty();
        if (agreementTermsHash == bytes32(0)) revert InvalidHash();

        _validateAcceptanceDeadline(
            acceptanceDeadline, agreement.selectionDeadline
        );

        agreement.developer = developer;
        agreement.agreementTermsHash = agreementTermsHash;
        agreement.acceptanceDeadline = acceptanceDeadline;
        agreement.state = AgreementState.Assigned;

        emit DeveloperAssigned(
            agreementId,
            agreement.sponsor,
            developer,
            agreementTermsHash,
            acceptanceDeadline
        );
    }

    function rejectAssignment(bytes32 agreementId) external {
        Agreement storage agreement = _requireAgreement(agreementId);
        _requireAssignedDeveloper(agreementId, agreement);

        if (agreement.state != AgreementState.Assigned) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }

        address rejectedDeveloper = agreement.developer;
        _clearAssignment(agreement);

        emit AssignmentRejected(agreementId, rejectedDeveloper);
    }

    function expireAssignment(bytes32 agreementId) external {
        Agreement storage agreement = _requireAgreement(agreementId);
        if (agreement.state != AgreementState.Assigned) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }
        if (block.timestamp <= agreement.acceptanceDeadline) {
            revert InvalidDeadline();
        }

        address expiredDeveloper = agreement.developer;
        _clearAssignment(agreement);

        emit AssignmentExpired(agreementId, expiredDeveloper);
    }

    function acceptAgreement(bytes32 agreementId) external nonReentrant {
        Agreement storage agreement = _requireAgreement(agreementId);
        _requireAssignedDeveloper(agreementId, agreement);

        if (agreement.state != AgreementState.Assigned) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }
        if (block.timestamp > agreement.acceptanceDeadline) {
            revert AcceptanceDeadlinePassed(agreementId);
        }

        bool verified;
        try dojangVerifier.isVerified(msg.sender, dojangAttesterId) returns (
            bool result
        ) {
            verified = result;
        } catch {
            revert DojangVerifierUnavailable();
        }

        if (!verified) {
            revert DojangVerificationRequired(msg.sender, dojangAttesterId);
        }

        agreement.state = AgreementState.Active;

        emit DojangVerificationChecked(
            agreementId,
            msg.sender,
            address(dojangVerifier),
            dojangAttesterId
        );
        emit AgreementAccepted(
            agreementId,
            agreement.sponsor,
            agreement.developer,
            agreement.agreementTermsHash
        );
    }

    function submitMilestone(
        bytes32 agreementId,
        uint8 milestoneIndex,
        bytes32 evidenceHash
    ) external {
        Agreement storage agreement = _requireActiveAgreement(agreementId);
        _requireAssignedDeveloper(agreementId, agreement);
        Milestone storage milestone =
            _requireCurrentMilestone(agreementId, agreement, milestoneIndex);

        if (
            milestone.state != MilestoneState.Pending
                && milestone.state != MilestoneState.RevisionRequested
        ) {
            revert InvalidMilestoneState(
                agreementId, milestoneIndex, milestone.state
            );
        }
        if (evidenceHash == bytes32(0)) revert InvalidHash();

        milestone.evidenceHash = evidenceHash;
        milestone.submittedAt = uint64(block.timestamp);
        milestone.submissionCount += 1;
        milestone.state = MilestoneState.Submitted;

        emit MilestoneSubmitted(
            agreementId,
            milestoneIndex,
            msg.sender,
            evidenceHash,
            milestone.submissionCount
        );
    }

    function requestRevision(
        bytes32 agreementId,
        uint8 milestoneIndex,
        bytes32 reasonHash
    ) external {
        Agreement storage agreement = _requireActiveAgreement(agreementId);
        _requireSponsor(agreementId, agreement);
        Milestone storage milestone =
            _requireCurrentMilestone(agreementId, agreement, milestoneIndex);

        if (milestone.state != MilestoneState.Submitted) {
            revert InvalidMilestoneState(
                agreementId, milestoneIndex, milestone.state
            );
        }
        uint256 claimableAt = _reviewClaimableAt(milestone);
        if (block.timestamp > claimableAt) {
            revert ReviewWindowExpired(claimableAt);
        }
        if (reasonHash == bytes32(0)) revert InvalidHash();

        milestone.revisionReasonHash = reasonHash;
        milestone.state = MilestoneState.RevisionRequested;

        emit RevisionRequested(
            agreementId, milestoneIndex, msg.sender, reasonHash
        );
    }

    function approveMilestone(bytes32 agreementId, uint8 milestoneIndex)
        external
    {
        Agreement storage agreement = _requireActiveAgreement(agreementId);
        _requireSponsor(agreementId, agreement);
        Milestone storage milestone =
            _requireCurrentMilestone(agreementId, agreement, milestoneIndex);

        if (milestone.state != MilestoneState.Submitted) {
            revert InvalidMilestoneState(
                agreementId, milestoneIndex, milestone.state
            );
        }

        uint256 amount = milestone.amount;
        _settleMilestone(
            agreementId,
            agreement,
            milestone,
            milestoneIndex,
            amount,
            0,
            MilestoneState.Claimable
        );

        emit MilestoneApproved(
            agreementId, milestoneIndex, msg.sender, amount
        );
    }

    function claimAfterReviewTimeout(
        bytes32 agreementId,
        uint8 milestoneIndex
    ) external {
        Agreement storage agreement = _requireActiveAgreement(agreementId);
        _requireAssignedDeveloper(agreementId, agreement);
        Milestone storage milestone =
            _requireCurrentMilestone(agreementId, agreement, milestoneIndex);

        if (milestone.state != MilestoneState.Submitted) {
            revert InvalidMilestoneState(
                agreementId, milestoneIndex, milestone.state
            );
        }

        uint256 claimableAt = _reviewClaimableAt(milestone);
        if (block.timestamp <= claimableAt) {
            revert ReviewWindowActive(claimableAt);
        }

        uint256 amount = milestone.amount;
        _settleMilestone(
            agreementId,
            agreement,
            milestone,
            milestoneIndex,
            amount,
            0,
            MilestoneState.Claimable
        );

        emit ReviewTimeoutClaimed(
            agreementId, milestoneIndex, msg.sender, amount
        );
    }

    function openDispute(
        bytes32 agreementId,
        uint8 milestoneIndex,
        uint8 reasonCode,
        bytes32 evidenceHash
    ) external {
        Agreement storage agreement = _requireActiveAgreement(agreementId);
        _requireParty(agreementId, agreement);
        Milestone storage milestone =
            _requireCurrentMilestone(agreementId, agreement, milestoneIndex);

        if (reasonCode == 0) revert InvalidDisputeReason();
        if (evidenceHash == bytes32(0)) revert InvalidHash();

        if (milestone.state == MilestoneState.Pending) {
            if (msg.sender != agreement.sponsor) {
                revert NotSponsor(agreementId, msg.sender);
            }
            uint256 disputableAt =
                uint256(milestone.dueAt) + milestone.gracePeriod;
            if (block.timestamp <= disputableAt) {
                revert MilestoneNotOverdue(disputableAt);
            }
        } else if (milestone.state == MilestoneState.Submitted) {
            if (
                msg.sender == agreement.sponsor
                    && block.timestamp > _reviewClaimableAt(milestone)
            ) {
                revert ReviewWindowExpired(_reviewClaimableAt(milestone));
            }
        } else if (milestone.state != MilestoneState.RevisionRequested) {
            revert InvalidMilestoneState(
                agreementId, milestoneIndex, milestone.state
            );
        }

        milestone.disputeReasonCode = reasonCode;
        milestone.disputeEvidenceHash = evidenceHash;
        milestone.state = MilestoneState.Disputed;

        emit DisputeOpened(
            agreementId,
            milestoneIndex,
            msg.sender,
            reasonCode,
            evidenceHash
        );
    }

    function resolveDispute(
        bytes32 agreementId,
        uint8 milestoneIndex,
        uint256 developerAmount,
        uint256 sponsorRefund,
        bytes32 resolutionHash
    ) external onlyRole(ARBITER_ROLE) {
        Agreement storage agreement = _requireActiveAgreement(agreementId);
        Milestone storage milestone =
            _requireCurrentMilestone(agreementId, agreement, milestoneIndex);

        if (milestone.state != MilestoneState.Disputed) {
            revert InvalidMilestoneState(
                agreementId, milestoneIndex, milestone.state
            );
        }
        if (resolutionHash == bytes32(0)) revert InvalidHash();

        uint256 resolutionTotal = developerAmount + sponsorRefund;
        if (resolutionTotal != milestone.amount) {
            revert InvalidResolutionTotal(milestone.amount, resolutionTotal);
        }

        _settleMilestone(
            agreementId,
            agreement,
            milestone,
            milestoneIndex,
            developerAmount,
            sponsorRefund,
            MilestoneState.Resolved
        );

        emit DisputeResolved(
            agreementId,
            milestoneIndex,
            msg.sender,
            developerAmount,
            sponsorRefund,
            resolutionHash
        );
    }

    function markUnassignedRefundable(bytes32 agreementId) external {
        Agreement storage agreement = _requireAgreement(agreementId);
        _requireSponsor(agreementId, agreement);

        if (
            agreement.state != AgreementState.FundedUnassigned
                && agreement.state != AgreementState.Assigned
        ) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }
        if (block.timestamp <= agreement.selectionDeadline) {
            revert InvalidDeadline();
        }

        agreement.state = AgreementState.Refundable;
        emit EscrowMarkedRefundable(agreementId, agreement.sponsor);
    }

    function claimUnassignedRefund(bytes32 agreementId) external {
        Agreement storage agreement = _requireAgreement(agreementId);
        _requireSponsor(agreementId, agreement);

        if (agreement.state != AgreementState.Refundable) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }

        uint256 amount = agreement.lockedAmount;
        if (amount == 0) revert InvalidAmount();

        agreement.lockedAmount = 0;
        agreement.state = AgreementState.Refunded;
        totalLocked -= amount;
        _creditClaimable(
            agreementId,
            type(uint8).max,
            agreement.sponsor,
            amount,
            ClaimKind.SponsorRefund
        );

        emit EscrowRefunded(agreementId, agreement.sponsor, amount);
    }

    /// @notice Anyone may sponsor gas, but funds always go to `account`.
    function withdrawFor(address account) external nonReentrant {
        if (account == address(0)) revert ZeroAddress();

        uint256 amount = claimable[account];
        if (amount == 0) revert NothingToWithdraw(account);

        claimable[account] = 0;
        totalClaimable -= amount;
        totalWithdrawn += amount;

        (bool success,) = payable(account).call{value: amount}("");
        if (!success) revert TransferFailed(account, amount);

        emit FundsWithdrawn(account, msg.sender, amount);
    }

    function pauseNewAgreements() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpauseNewAgreements() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    /// @notice Canonical sponsor-scoped ID used by `createEscrow`.
    /// @dev `listingTermsHash` should commit to an application-issued nonce.
    function deriveAgreementId(address sponsor, bytes32 listingTermsHash)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                block.chainid, address(this), sponsor, listingTermsHash
            )
        );
    }

    function getAgreement(bytes32 agreementId)
        external
        view
        returns (Agreement memory)
    {
        Agreement memory agreement = _agreements[agreementId];
        if (agreement.state == AgreementState.None) {
            revert AgreementNotFound(agreementId);
        }
        return agreement;
    }

    function getMilestone(bytes32 agreementId, uint8 milestoneIndex)
        external
        view
        returns (Milestone memory)
    {
        Agreement storage agreement = _requireAgreement(agreementId);
        if (milestoneIndex >= agreement.milestoneCount) {
            revert InvalidMilestoneIndex(agreementId, milestoneIndex);
        }
        return _milestones[agreementId][milestoneIndex];
    }

    function accountingInvariantHolds() external view returns (bool) {
        return totalLocked + totalClaimable + totalWithdrawn == totalDeposited;
    }

    function _settleMilestone(
        bytes32 agreementId,
        Agreement storage agreement,
        Milestone storage milestone,
        uint8 milestoneIndex,
        uint256 developerAmount,
        uint256 sponsorRefund,
        MilestoneState finalState
    ) internal {
        uint256 amount = milestone.amount;
        agreement.lockedAmount -= amount;
        totalLocked -= amount;
        milestone.state = finalState;

        if (developerAmount != 0) {
            _creditClaimable(
                agreementId,
                milestoneIndex,
                agreement.developer,
                developerAmount,
                ClaimKind.DeveloperPayout
            );
        }
        if (sponsorRefund != 0) {
            _creditClaimable(
                agreementId,
                milestoneIndex,
                agreement.sponsor,
                sponsorRefund,
                ClaimKind.SponsorRefund
            );
        }

        agreement.currentMilestone += 1;
        if (agreement.currentMilestone == agreement.milestoneCount) {
            agreement.state = AgreementState.Completed;
            emit AgreementCompleted(
                agreementId, agreement.sponsor, agreement.developer
            );
        }
    }

    function _creditClaimable(
        bytes32 agreementId,
        uint8 milestoneIndex,
        address account,
        uint256 amount,
        ClaimKind kind
    ) internal {
        claimable[account] += amount;
        totalClaimable += amount;
        emit FundsMadeClaimable(
            agreementId, milestoneIndex, account, amount, kind
        );
    }

    function _clearAssignment(Agreement storage agreement) internal {
        agreement.developer = address(0);
        agreement.agreementTermsHash = bytes32(0);
        agreement.acceptanceDeadline = 0;
        agreement.state = AgreementState.FundedUnassigned;
    }

    function _validateSelectionDeadline(uint64 selectionDeadline)
        internal
        view
    {
        if (
            selectionDeadline <= block.timestamp
                || selectionDeadline > block.timestamp + MAX_SELECTION_PERIOD
        ) {
            revert InvalidDeadline();
        }
    }

    function _validateAcceptanceDeadline(
        uint64 acceptanceDeadline,
        uint64 selectionDeadline
    ) internal view {
        if (
            acceptanceDeadline <= block.timestamp
                || acceptanceDeadline > selectionDeadline
        ) {
            revert InvalidDeadline();
        }
    }

    function _reviewClaimableAt(Milestone storage milestone)
        internal
        view
        returns (uint256)
    {
        return uint256(milestone.submittedAt) + milestone.reviewPeriod;
    }

    function _requireAgreement(bytes32 agreementId)
        internal
        view
        returns (Agreement storage agreement)
    {
        agreement = _agreements[agreementId];
        if (agreement.state == AgreementState.None) {
            revert AgreementNotFound(agreementId);
        }
    }

    function _requireActiveAgreement(bytes32 agreementId)
        internal
        view
        returns (Agreement storage agreement)
    {
        agreement = _requireAgreement(agreementId);
        if (agreement.state != AgreementState.Active) {
            revert InvalidAgreementState(agreementId, agreement.state);
        }
    }

    function _requireCurrentMilestone(
        bytes32 agreementId,
        Agreement storage agreement,
        uint8 milestoneIndex
    ) internal view returns (Milestone storage milestone) {
        if (milestoneIndex >= agreement.milestoneCount) {
            revert InvalidMilestoneIndex(agreementId, milestoneIndex);
        }
        if (milestoneIndex != agreement.currentMilestone) {
            revert MilestoneNotCurrent(
                agreementId, milestoneIndex, agreement.currentMilestone
            );
        }
        milestone = _milestones[agreementId][milestoneIndex];
    }

    function _requireSponsor(
        bytes32 agreementId,
        Agreement storage agreement
    ) internal view {
        if (msg.sender != agreement.sponsor) {
            revert NotSponsor(agreementId, msg.sender);
        }
    }

    function _requireAssignedDeveloper(
        bytes32 agreementId,
        Agreement storage agreement
    ) internal view {
        if (msg.sender != agreement.developer) {
            revert NotAssignedDeveloper(agreementId, msg.sender);
        }
    }

    function _requireParty(
        bytes32 agreementId,
        Agreement storage agreement
    ) internal view {
        if (
            msg.sender != agreement.sponsor
                && msg.sender != agreement.developer
        ) {
            revert NotAgreementParty(agreementId, msg.sender);
        }
    }
}
