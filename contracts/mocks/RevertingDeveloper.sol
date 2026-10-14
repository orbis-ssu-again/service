// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface IGidanDeveloperActions {
    function acceptAgreement(bytes32 agreementId) external;

    function submitMilestone(
        bytes32 agreementId,
        uint8 milestoneIndex,
        bytes32 evidenceHash
    ) external;
}

/// @notice Test-only developer wallet that can reject native-token transfers.
contract RevertingDeveloper {
    bool public rejectNative = true;

    function accept(address escrow, bytes32 agreementId) external {
        IGidanDeveloperActions(escrow).acceptAgreement(agreementId);
    }

    function submit(
        address escrow,
        bytes32 agreementId,
        uint8 milestoneIndex,
        bytes32 evidenceHash
    ) external {
        IGidanDeveloperActions(escrow).submitMilestone(
            agreementId, milestoneIndex, evidenceHash
        );
    }

    function setRejectNative(bool value) external {
        rejectNative = value;
    }

    receive() external payable {
        if (rejectNative) revert("NATIVE_TRANSFER_REJECTED");
    }
}
