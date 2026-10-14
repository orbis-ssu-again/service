// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Minimal GIWA Dojang read interface used by GIDAN.
interface IDojangScroll {
    function isVerified(address primaryAddress, bytes32 attesterId) external view returns (bool);
}
