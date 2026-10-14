// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDojangScroll} from "../interfaces/IDojangScroll.sol";

contract MockDojangScroll is IDojangScroll {
    mapping(address account => mapping(bytes32 attesterId => bool verified))
        public verified;
    bool public shouldRevert;

    function setVerified(address account, bytes32 attesterId, bool value)
        external
    {
        verified[account][attesterId] = value;
    }

    function setShouldRevert(bool value) external {
        shouldRevert = value;
    }

    function isVerified(address account, bytes32 attesterId)
        external
        view
        returns (bool)
    {
        if (shouldRevert) revert("DOJANG_UNAVAILABLE");
        return verified[account][attesterId];
    }
}
