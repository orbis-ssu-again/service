// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IGidanEscrowActions {
    function acceptAgreement(bytes32 agreementId) external;
    function submitMilestone(
        bytes32 agreementId,
        uint8 milestoneIndex,
        bytes32 evidenceHash
    ) external;
    function withdrawFor(address account) external;
}

/// @notice Test receiver that attempts a nested withdrawal while accepting ETH.
contract ReentrantDeveloper {
    IGidanEscrowActions public escrow;
    bool public reentryAttempted;

    receive() external payable {
        if (!reentryAttempted) {
            reentryAttempted = true;
            try escrow.withdrawFor(address(this)) {} catch {}
        }
    }

    function accept(address escrow_, bytes32 agreementId) external {
        escrow = IGidanEscrowActions(escrow_);
        escrow.acceptAgreement(agreementId);
    }

    function submit(
        address escrow_,
        bytes32 agreementId,
        uint8 milestoneIndex,
        bytes32 evidenceHash
    ) external {
        IGidanEscrowActions(escrow_).submitMilestone(
            agreementId, milestoneIndex, evidenceHash
        );
    }
}
