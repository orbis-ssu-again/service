import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { encodeAbiParameters, keccak256 } from "viem";

import {
  canonicalizeAgreement,
  canonicalizeListing,
} from "../packages/domain/canonical-agreement";

const connection = await network.create({
  network: "hardhatOp",
  chainType: "op",
});
const { viem, networkHelpers } = connection;

const ZERO_ADDRESS =
  "0x0000000000000000000000000000000000000000" as const;
const ZERO_HASH =
  "0x0000000000000000000000000000000000000000000000000000000000000000" as const;
const DAY = 24 * 60 * 60;
const MILESTONE_ONE = 1_000_000_000_000_000n;
const MILESTONE_TWO = 2_000_000_000_000_000n;
const DOJANG_ATTESTER_ID =
  "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd" as const;

function hash(index: number): `0x${string}` {
  return `0x${index.toString(16).padStart(64, "0")}`;
}

async function deploySystem({
  adminTransferDelay = 0,
}: {
  adminTransferDelay?: number;
} = {}) {
  const [
    admin,
    arbiter,
    pauser,
    sponsor,
    developer,
    secondDeveloper,
    other,
  ] = await viem.getWalletClients();

  const dojang = await viem.deployContract("MockDojangScroll");
  const escrow = await viem.deployContract("GidanMilestoneEscrowV1", [
    admin.account.address,
    arbiter.account.address,
    pauser.account.address,
    dojang.address,
    DOJANG_ATTESTER_ID,
    adminTransferDelay,
  ]);

  return {
    admin,
    arbiter,
    pauser,
    sponsor,
    developer,
    secondDeveloper,
    other,
    dojang,
    escrow,
  };
}

async function createDirectEscrow(
  system: Awaited<ReturnType<typeof deploySystem>>,
  {
    listingTermsHash = hash(10),
    initialDeveloper = system.developer.account.address,
    amounts = [MILESTONE_ONE, MILESTONE_TWO],
  }: {
    listingTermsHash?: `0x${string}`;
    initialDeveloper?: `0x${string}`;
    amounts?: bigint[];
  } = {},
) {
  const now = await networkHelpers.time.latest();
  const agreementId = await system.escrow.read.deriveAgreementId([
    system.sponsor.account.address,
    listingTermsHash,
  ]);
  const selectionDeadline = BigInt(now + 3 * DAY);
  const acceptanceDeadline = BigInt(now + DAY);
  const milestones = amounts.map((amount, index) => ({
    amount,
    dueAt: BigInt(now + (7 + index * 7) * DAY),
    gracePeriod: DAY,
    reviewPeriod: 2 * DAY,
    acceptanceCriteriaHash: hash(100 + index),
  }));

  await system.escrow.write.createEscrow(
    [
      {
        agreementId,
        initialDeveloper,
        listingTermsHash,
        agreementTermsHash: hash(11),
        selectionDeadline,
        acceptanceDeadline,
      },
      milestones,
    ],
    {
      account: system.sponsor.account,
      value: amounts.reduce((total, amount) => total + amount, 0n),
    },
  );

  return {
    agreementId,
    selectionDeadline,
    acceptanceDeadline,
    milestones,
  };
}

async function createOpenEscrow(
  system: Awaited<ReturnType<typeof deploySystem>>,
  listingTermsHash = hash(20),
) {
  const now = await networkHelpers.time.latest();
  const agreementId = await system.escrow.read.deriveAgreementId([
    system.sponsor.account.address,
    listingTermsHash,
  ]);
  const selectionDeadline = BigInt(now + 3 * DAY);
  const milestones = [
    {
      amount: MILESTONE_ONE,
      dueAt: BigInt(now + 7 * DAY),
      gracePeriod: DAY,
      reviewPeriod: 2 * DAY,
      acceptanceCriteriaHash: hash(200),
    },
  ];

  await system.escrow.write.createEscrow(
    [
      {
        agreementId,
        initialDeveloper: ZERO_ADDRESS,
        listingTermsHash,
        agreementTermsHash: ZERO_HASH,
        selectionDeadline,
        acceptanceDeadline: 0n,
      },
      milestones,
    ],
    {
      account: system.sponsor.account,
      value: MILESTONE_ONE,
    },
  );

  return { agreementId, selectionDeadline, milestones };
}

async function verifyAndAccept(
  system: Awaited<ReturnType<typeof deploySystem>>,
  agreementId: `0x${string}`,
  developer = system.developer,
) {
  await system.dojang.write.setVerified([
    developer.account.address,
    DOJANG_ATTESTER_ID,
    true,
  ]);
  await system.escrow.write.acceptAgreement([agreementId], {
    account: developer.account,
  });
}

describe("GidanMilestoneEscrowV1", async function () {
  it("uses the shared canonical listing and agreement hashes on-chain", async function () {
    const system = await deploySystem();
    const now = await networkHelpers.time.latest();
    const selectionDeadline = now + 3 * DAY;
    const dueAt = now + 7 * DAY;
    const listing = canonicalizeListing({
      giwaFeatureRequirements: ["Dojang", "Safe", "Flashblocks"],
      initialDeveloper: system.developer.account.address,
      licenseSpdxId: "Apache-2.0",
      milestones: [
        {
          acceptanceCriteriaHash: hash(90),
          amountWei: MILESTONE_ONE,
          dueAt,
          gracePeriodSeconds: DAY,
          reviewPeriodSeconds: 2 * DAY,
        },
      ],
      nonce: "e93b2764-1ca0-4ad7-a1e7-ccfdda72d52c",
      repositoryUrl: "https://github.com/gidan-labs/example",
      selectionDeadline,
      sourceType: "direct_offer",
      sponsor: system.sponsor.account.address,
      summary: "공용 canonical hash를 검증합니다.",
      title: "Canonical hash fixture",
    });
    const agreementTerms = canonicalizeAgreement({
      developer: system.developer.account.address,
      listingTermsHash: listing.hash,
      nonce: "ca50f251-005f-4a25-80c5-231bdbf7e988",
      selectedApplicationId: null,
      sourceRecordId: "080a0afd-8d37-40ba-b8aa-e370ae6dca4a",
      sourceType: "direct_offer",
      sponsor: system.sponsor.account.address,
      termsRevision: 1,
    });

    const agreementId = await system.escrow.read.deriveAgreementId([
      system.sponsor.account.address,
      listing.hash,
    ]);
    const chainId = await (await viem.getPublicClient()).getChainId();
    assert.equal(
      agreementId,
      keccak256(
        encodeAbiParameters(
          [
            { type: "uint256" },
            { type: "address" },
            { type: "address" },
            { type: "bytes32" },
          ],
          [
            BigInt(chainId),
            system.escrow.address,
            system.sponsor.account.address,
            listing.hash,
          ],
        ),
      ),
    );

    await system.escrow.write.createEscrow(
      [
        {
          agreementId,
          initialDeveloper: system.developer.account.address,
          listingTermsHash: listing.hash,
          agreementTermsHash: agreementTerms.hash,
          selectionDeadline: BigInt(selectionDeadline),
          acceptanceDeadline: BigInt(now + DAY),
        },
        [
          {
            amount: MILESTONE_ONE,
            dueAt: BigInt(dueAt),
            gracePeriod: DAY,
            reviewPeriod: 2 * DAY,
            acceptanceCriteriaHash: hash(90),
          },
        ],
      ],
      { account: system.sponsor.account, value: MILESTONE_ONE },
    );

    const stored = await system.escrow.read.getAgreement([agreementId]);
    assert.equal(stored.listingTermsHash, listing.hash);
    assert.equal(stored.agreementTermsHash, agreementTerms.hash);
  });

  it("executes direct offer milestones without double payment", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system);
    await verifyAndAccept(system, agreementId);

    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(300)],
      { account: system.developer.account },
    );

    await viem.assertions.emitWithArgs(
      system.escrow.write.approveMilestone([agreementId, 0], {
        account: system.sponsor.account,
      }),
      system.escrow,
      "MilestoneApproved",
      [
        agreementId,
        0,
        system.sponsor.account.address,
        MILESTONE_ONE,
      ],
    );

    const agreementAfterFirst =
      await system.escrow.read.getAgreement([agreementId]);
    assert.equal(agreementAfterFirst.currentMilestone, 1);
    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      MILESTONE_ONE,
    );

    await viem.assertions.revertWithCustomError(
      system.escrow.write.approveMilestone([agreementId, 0], {
        account: system.sponsor.account,
      }),
      system.escrow,
      "MilestoneNotCurrent",
    );

    await system.escrow.write.submitMilestone(
      [agreementId, 1, hash(301)],
      { account: system.developer.account },
    );
    await viem.assertions.emitWithArgs(
      system.escrow.write.approveMilestone([agreementId, 1], {
        account: system.sponsor.account,
      }),
      system.escrow,
      "AgreementCompleted",
      [
        agreementId,
        system.sponsor.account.address,
        system.developer.account.address,
      ],
    );

    const completed = await system.escrow.read.getAgreement([agreementId]);
    assert.equal(completed.state, 4);
    assert.equal(completed.lockedAmount, 0n);
    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      MILESTONE_ONE + MILESTONE_TWO,
    );

    await system.escrow.write.withdrawFor(
      [system.developer.account.address],
      { account: system.other.account },
    );

    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      0n,
    );
    assert.equal(
      await system.escrow.read.totalWithdrawn(),
      MILESTONE_ONE + MILESTONE_TWO,
    );
    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("fails closed on Dojang errors but never rechecks an active agreement", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system, {
      amounts: [MILESTONE_ONE],
    });

    await viem.assertions.revertWithCustomError(
      system.escrow.write.acceptAgreement([agreementId], {
        account: system.developer.account,
      }),
      system.escrow,
      "DojangVerificationRequired",
    );

    await system.dojang.write.setShouldRevert([true]);
    await viem.assertions.revertWithCustomError(
      system.escrow.write.acceptAgreement([agreementId], {
        account: system.developer.account,
      }),
      system.escrow,
      "DojangVerifierUnavailable",
    );

    await system.dojang.write.setShouldRevert([false]);
    await system.dojang.write.setVerified([
      system.developer.account.address,
      DOJANG_ATTESTER_ID,
      true,
    ]);
    await viem.assertions.emitWithArgs(
      system.escrow.write.acceptAgreement([agreementId], {
        account: system.developer.account,
      }),
      system.escrow,
      "DojangVerificationChecked",
      [
        agreementId,
        system.developer.account.address,
        system.dojang.address,
        DOJANG_ATTESTER_ID,
      ],
    );
    await system.dojang.write.setVerified([
      system.developer.account.address,
      DOJANG_ATTESTER_ID,
      false,
    ]);

    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(310)],
      { account: system.developer.account },
    );
    await system.escrow.write.approveMilestone([agreementId, 0], {
      account: system.sponsor.account,
    });

    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      MILESTONE_ONE,
    );
  });

  it("supports revision and developer timeout claims", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system, {
      amounts: [MILESTONE_ONE],
    });
    await verifyAndAccept(system, agreementId);

    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(320)],
      { account: system.developer.account },
    );
    await system.escrow.write.requestRevision(
      [agreementId, 0, hash(321)],
      { account: system.sponsor.account },
    );
    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(322)],
      { account: system.developer.account },
    );

    await viem.assertions.revertWithCustomError(
      system.escrow.write.claimAfterReviewTimeout([agreementId, 0], {
        account: system.developer.account,
      }),
      system.escrow,
      "ReviewWindowActive",
    );

    const submitted =
      await system.escrow.read.getMilestone([agreementId, 0]);
    await networkHelpers.time.increaseTo(
      Number(submitted.submittedAt) + submitted.reviewPeriod + 1,
    );

    await system.escrow.write.claimAfterReviewTimeout([agreementId, 0], {
      account: system.developer.account,
    });

    const completed = await system.escrow.read.getAgreement([agreementId]);
    const milestone =
      await system.escrow.read.getMilestone([agreementId, 0]);
    assert.equal(completed.state, 4);
    assert.equal(milestone.submissionCount, 2);
    assert.equal(milestone.state, 3);
    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      MILESTONE_ONE,
    );
  });

  it("closes late sponsor actions before a developer timeout claim", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system, {
      amounts: [MILESTONE_ONE],
    });
    await verifyAndAccept(system, agreementId);
    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(324)],
      { account: system.developer.account },
    );

    const submitted =
      await system.escrow.read.getMilestone([agreementId, 0]);
    const claimableAt =
      Number(submitted.submittedAt) + submitted.reviewPeriod;
    await networkHelpers.time.increaseTo(claimableAt + 1);

    await viem.assertions.revertWithCustomError(
      system.escrow.write.requestRevision(
        [agreementId, 0, hash(325)],
        { account: system.sponsor.account },
      ),
      system.escrow,
      "ReviewWindowExpired",
    );
    await viem.assertions.revertWithCustomError(
      system.escrow.write.openDispute(
        [agreementId, 0, 1, hash(326)],
        { account: system.sponsor.account },
      ),
      system.escrow,
      "ReviewWindowExpired",
    );

    await system.escrow.write.claimAfterReviewTimeout([agreementId, 0], {
      account: system.developer.account,
    });
    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      MILESTONE_ONE,
    );
  });

  it("lets either party dispute submitted work and only the arbiter split funds", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system, {
      amounts: [MILESTONE_ONE],
    });
    await verifyAndAccept(system, agreementId);
    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(330)],
      { account: system.developer.account },
    );
    await system.escrow.write.openDispute(
      [agreementId, 0, 1, hash(331)],
      { account: system.developer.account },
    );

    await viem.assertions.revertWithCustomError(
      system.escrow.write.resolveDispute(
        [agreementId, 0, 600n, MILESTONE_ONE - 600n, hash(332)],
        { account: system.other.account },
      ),
      system.escrow,
      "AccessControlUnauthorizedAccount",
    );
    await viem.assertions.revertWithCustomError(
      system.escrow.write.resolveDispute(
        [agreementId, 0, 600n, 399n, hash(332)],
        { account: system.arbiter.account },
      ),
      system.escrow,
      "InvalidResolutionTotal",
    );

    const developerAmount = 600_000_000_000_000n;
    const sponsorRefund = MILESTONE_ONE - developerAmount;
    await system.escrow.write.resolveDispute(
      [
        agreementId,
        0,
        developerAmount,
        sponsorRefund,
        hash(333),
      ],
      { account: system.arbiter.account },
    );

    assert.equal(
      await system.escrow.read.claimable([
        system.developer.account.address,
      ]),
      developerAmount,
    );
    assert.equal(
      await system.escrow.read.claimable([
        system.sponsor.account.address,
      ]),
      sponsorRefund,
    );
    assert.equal(
      (await system.escrow.read.getMilestone([agreementId, 0])).state,
      5,
    );

    await system.escrow.write.withdrawFor(
      [system.developer.account.address],
      { account: system.other.account },
    );
    await system.escrow.write.withdrawFor(
      [system.sponsor.account.address],
      { account: system.other.account },
    );

    assert.equal(await system.escrow.read.totalWithdrawn(), MILESTONE_ONE);
    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("converges Open RFP selection, rejection, expiry and refund safely", async function () {
    const system = await deploySystem();
    const { agreementId, selectionDeadline } =
      await createOpenEscrow(system);
    const now = await networkHelpers.time.latest();

    await system.escrow.write.assignDeveloper(
      [
        agreementId,
        system.developer.account.address,
        hash(340),
        BigInt(now + 500),
      ],
      { account: system.sponsor.account },
    );
    await system.escrow.write.rejectAssignment([agreementId], {
      account: system.developer.account,
    });

    await system.escrow.write.assignDeveloper(
      [
        agreementId,
        system.secondDeveloper.account.address,
        hash(341),
        BigInt(now + 700),
      ],
      { account: system.sponsor.account },
    );
    await networkHelpers.time.increaseTo(now + 701);
    await system.escrow.write.expireAssignment([agreementId], {
      account: system.other.account,
    });

    const unassigned =
      await system.escrow.read.getAgreement([agreementId]);
    assert.equal(unassigned.state, 1);
    assert.equal(unassigned.developer, ZERO_ADDRESS);

    await networkHelpers.time.increaseTo(Number(selectionDeadline) + 1);
    await system.escrow.write.markUnassignedRefundable([agreementId], {
      account: system.sponsor.account,
    });
    await system.escrow.write.claimUnassignedRefund([agreementId], {
      account: system.sponsor.account,
    });

    const refunded = await system.escrow.read.getAgreement([agreementId]);
    assert.equal(refunded.state, 6);
    assert.equal(refunded.lockedAmount, 0n);
    assert.equal(
      await system.escrow.read.claimable([
        system.sponsor.account.address,
      ]),
      MILESTONE_ONE,
    );

    await system.escrow.write.withdrawFor(
      [system.sponsor.account.address],
      { account: system.other.account },
    );
    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("pauses only new creation and assignment, not funded settlement", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system, {
      listingTermsHash: hash(50),
      amounts: [MILESTONE_ONE],
    });
    const open = await createOpenEscrow(system, hash(51));

    await system.dojang.write.setVerified([
      system.developer.account.address,
      DOJANG_ATTESTER_ID,
      true,
    ]);
    await system.escrow.write.pauseNewAgreements({
      account: system.pauser.account,
    });

    const now = await networkHelpers.time.latest();
    const pausedListingTermsHash = hash(350);
    const pausedAgreementId =
      await system.escrow.read.deriveAgreementId([
        system.sponsor.account.address,
        pausedListingTermsHash,
      ]);
    await viem.assertions.revertWithCustomError(
      system.escrow.write.createEscrow(
        [
          {
            agreementId: pausedAgreementId,
            initialDeveloper: ZERO_ADDRESS,
            listingTermsHash: pausedListingTermsHash,
            agreementTermsHash: ZERO_HASH,
            selectionDeadline: BigInt(now + DAY),
            acceptanceDeadline: 0n,
          },
          [
            {
              amount: MILESTONE_ONE,
              dueAt: BigInt(now + 2 * DAY),
              gracePeriod: DAY,
              reviewPeriod: DAY,
              acceptanceCriteriaHash: hash(351),
            },
          ],
        ],
        { account: system.sponsor.account, value: MILESTONE_ONE },
      ),
      system.escrow,
      "EnforcedPause",
    );
    await viem.assertions.revertWithCustomError(
      system.escrow.write.assignDeveloper(
        [
          open.agreementId,
          system.developer.account.address,
          hash(352),
          BigInt(now + 500),
        ],
        { account: system.sponsor.account },
      ),
      system.escrow,
      "EnforcedPause",
    );

    await system.escrow.write.acceptAgreement([agreementId], {
      account: system.developer.account,
    });
    await system.escrow.write.submitMilestone(
      [agreementId, 0, hash(353)],
      { account: system.developer.account },
    );
    await system.escrow.write.approveMilestone([agreementId, 0], {
      account: system.sponsor.account,
    });
    await system.escrow.write.withdrawFor(
      [system.developer.account.address],
      { account: system.other.account },
    );

    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("allows sponsor overdue disputes but rejects premature pending disputes", async function () {
    const system = await deploySystem();
    const { agreementId } = await createDirectEscrow(system, {
      amounts: [MILESTONE_ONE],
    });
    await verifyAndAccept(system, agreementId);

    await viem.assertions.revertWithCustomError(
      system.escrow.write.openDispute(
        [agreementId, 0, 2, hash(360)],
        { account: system.developer.account },
      ),
      system.escrow,
      "NotSponsor",
    );
    await viem.assertions.revertWithCustomError(
      system.escrow.write.openDispute(
        [agreementId, 0, 2, hash(361)],
        { account: system.sponsor.account },
      ),
      system.escrow,
      "MilestoneNotOverdue",
    );

    const milestone =
      await system.escrow.read.getMilestone([agreementId, 0]);
    await networkHelpers.time.increaseTo(
      Number(milestone.dueAt) + milestone.gracePeriod + 1,
    );
    await system.escrow.write.openDispute(
      [agreementId, 0, 2, hash(362)],
      { account: system.sponsor.account },
    );
    await system.escrow.write.resolveDispute(
      [agreementId, 0, 0n, MILESTONE_ONE, hash(363)],
      { account: system.arbiter.account },
    );

    assert.equal(
      await system.escrow.read.claimable([
        system.sponsor.account.address,
      ]),
      MILESTONE_ONE,
    );
  });

  it("isolates a reverting recipient without losing its claim", async function () {
    const system = await deploySystem();
    const receiver = await viem.deployContract("RevertingDeveloper");
    const { agreementId } = await createDirectEscrow(system, {
      initialDeveloper: receiver.address,
      amounts: [MILESTONE_ONE],
    });

    await system.dojang.write.setVerified([
      receiver.address,
      DOJANG_ATTESTER_ID,
      true,
    ]);
    await receiver.write.accept([system.escrow.address, agreementId]);
    await receiver.write.submit([
      system.escrow.address,
      agreementId,
      0,
      hash(370),
    ]);
    await system.escrow.write.approveMilestone([agreementId, 0], {
      account: system.sponsor.account,
    });

    await viem.assertions.revertWithCustomError(
      system.escrow.write.withdrawFor([receiver.address], {
        account: system.other.account,
      }),
      system.escrow,
      "TransferFailed",
    );
    assert.equal(
      await system.escrow.read.claimable([receiver.address]),
      MILESTONE_ONE,
    );
    assert.equal(await system.escrow.read.totalWithdrawn(), 0n);

    await receiver.write.setRejectNative([false]);
    await system.escrow.write.withdrawFor([receiver.address], {
      account: system.other.account,
    });

    assert.equal(await system.escrow.read.claimable([receiver.address]), 0n);
    assert.equal(await system.escrow.read.totalWithdrawn(), MILESTONE_ONE);
    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("prevents a recipient from reentering withdrawal", async function () {
    const system = await deploySystem();
    const receiver = await viem.deployContract("ReentrantDeveloper");
    const { agreementId } = await createDirectEscrow(system, {
      initialDeveloper: receiver.address,
      amounts: [MILESTONE_ONE],
    });

    await system.dojang.write.setVerified([
      receiver.address,
      DOJANG_ATTESTER_ID,
      true,
    ]);
    await receiver.write.accept([system.escrow.address, agreementId]);
    await receiver.write.submit([
      system.escrow.address,
      agreementId,
      0,
      hash(375),
    ]);
    await system.escrow.write.approveMilestone([agreementId, 0], {
      account: system.sponsor.account,
    });

    await system.escrow.write.withdrawFor([receiver.address], {
      account: system.other.account,
    });

    assert.equal(await receiver.read.reentryAttempted(), true);
    assert.equal(await system.escrow.read.claimable([receiver.address]), 0n);
    assert.equal(await system.escrow.read.totalWithdrawn(), MILESTONE_ONE);
    assert.equal(
      await (await viem.getPublicClient()).getBalance({
        address: receiver.address,
      }),
      MILESTONE_ONE,
    );
    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("rejects ID squatting, self-dealing and deposit mismatches", async function () {
    const system = await deploySystem();
    const now = await networkHelpers.time.latest();
    const selfDealingListingTermsHash = hash(381);
    const selfDealingAgreementId =
      await system.escrow.read.deriveAgreementId([
        system.sponsor.account.address,
        selfDealingListingTermsHash,
      ]);
    const mismatchListingTermsHash = hash(383);
    const mismatchAgreementId =
      await system.escrow.read.deriveAgreementId([
        system.sponsor.account.address,
        mismatchListingTermsHash,
      ]);
    const milestone = {
      amount: MILESTONE_ONE,
      dueAt: BigInt(now + 7 * DAY),
      gracePeriod: DAY,
      reviewPeriod: DAY,
      acceptanceCriteriaHash: hash(380),
    };

    await viem.assertions.revertWithCustomError(
      system.escrow.write.createEscrow(
        [
          {
            agreementId: selfDealingAgreementId,
            initialDeveloper: system.developer.account.address,
            listingTermsHash: selfDealingListingTermsHash,
            agreementTermsHash: hash(390),
            selectionDeadline: BigInt(now + 3 * DAY),
            acceptanceDeadline: BigInt(now + DAY),
          },
          [milestone],
        ],
        { account: system.other.account, value: MILESTONE_ONE },
      ),
      system.escrow,
      "InvalidAgreementId",
    );

    await viem.assertions.revertWithCustomError(
      system.escrow.write.createEscrow(
        [
          {
            agreementId: selfDealingAgreementId,
            initialDeveloper: system.sponsor.account.address,
            listingTermsHash: selfDealingListingTermsHash,
            agreementTermsHash: hash(382),
            selectionDeadline: BigInt(now + 3 * DAY),
            acceptanceDeadline: BigInt(now + DAY),
          },
          [milestone],
        ],
        { account: system.sponsor.account, value: MILESTONE_ONE },
      ),
      system.escrow,
      "SameParty",
    );

    await viem.assertions.revertWithCustomError(
      system.escrow.write.createEscrow(
        [
          {
            agreementId: mismatchAgreementId,
            initialDeveloper: system.developer.account.address,
            listingTermsHash: mismatchListingTermsHash,
            agreementTermsHash: hash(384),
            selectionDeadline: BigInt(now + 3 * DAY),
            acceptanceDeadline: BigInt(now + DAY),
          },
          [milestone],
        ],
        { account: system.sponsor.account, value: MILESTONE_ONE - 1n },
      ),
      system.escrow,
      "DepositMismatch",
    );

    assert.equal(await system.escrow.read.totalDeposited(), 0n);
    assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
  });

  it("accepts maximum valid limits and rejects values beyond them", async function () {
    const system = await deploySystem();
    const now = await networkHelpers.time.latest();
    const listingTermsHash = hash(400);
    const agreementId = await system.escrow.read.deriveAgreementId([
      system.sponsor.account.address,
      listingTermsHash,
    ]);
    const selectionDeadline = BigInt(now + 90 * DAY);
    const maxAgreementDueAt = BigInt(now + 365 * DAY);
    const milestones = Array.from({ length: 5 }, (_, index) => ({
      amount: 1n,
      dueAt:
        index === 4
          ? maxAgreementDueAt
          : selectionDeadline + BigInt((index + 1) * DAY),
      gracePeriod: 30 * DAY,
      reviewPeriod: 30 * DAY,
      acceptanceCriteriaHash: hash(401 + index),
    }));

    await system.escrow.write.createEscrow(
      [
        {
          agreementId,
          initialDeveloper: ZERO_ADDRESS,
          listingTermsHash,
          agreementTermsHash: ZERO_HASH,
          selectionDeadline,
          acceptanceDeadline: 0n,
        },
        milestones,
      ],
      { account: system.sponsor.account, value: 5n },
    );

    assert.equal(
      (await system.escrow.read.getAgreement([agreementId])).milestoneCount,
      5,
    );

    const invalidListingTermsHash = hash(410);
    const invalidAgreementId =
      await system.escrow.read.deriveAgreementId([
        system.sponsor.account.address,
        invalidListingTermsHash,
      ]);
    const invalidNow = await networkHelpers.time.latest();
    await viem.assertions.revertWithCustomError(
      system.escrow.write.createEscrow(
        [
          {
            agreementId: invalidAgreementId,
            initialDeveloper: ZERO_ADDRESS,
            listingTermsHash: invalidListingTermsHash,
            agreementTermsHash: ZERO_HASH,
            selectionDeadline: BigInt(invalidNow + 90 * DAY + 10),
            acceptanceDeadline: 0n,
          },
          [
            {
              amount: 1n,
              dueAt: BigInt(invalidNow + 91 * DAY),
              gracePeriod: DAY,
              reviewPeriod: DAY,
              acceptanceCriteriaHash: hash(411),
            },
          ],
        ],
        { account: system.sponsor.account, value: 1n },
      ),
      system.escrow,
      "InvalidDeadline",
    );
  });

  it("enforces role administration and delayed default-admin transfer", async function () {
    const system = await deploySystem({ adminTransferDelay: 2 * DAY });
    const pauserRole = await system.escrow.read.PAUSER_ROLE();

    await viem.assertions.revertWithCustomError(
      system.escrow.write.grantRole(
        [pauserRole, system.other.account.address],
        { account: system.other.account },
      ),
      system.escrow,
      "AccessControlUnauthorizedAccount",
    );

    await system.escrow.write.grantRole(
      [pauserRole, system.other.account.address],
      { account: system.admin.account },
    );
    assert.equal(
      await system.escrow.read.hasRole([
        pauserRole,
        system.other.account.address,
      ]),
      true,
    );
    await system.escrow.write.revokeRole(
      [pauserRole, system.other.account.address],
      { account: system.admin.account },
    );

    await system.escrow.write.beginDefaultAdminTransfer(
      [system.other.account.address],
      { account: system.admin.account },
    );
    await assert.rejects(
      system.escrow.write.acceptDefaultAdminTransfer({
        account: system.other.account,
      }),
    );
    await networkHelpers.time.increase(2 * DAY + 1);
    await system.escrow.write.acceptDefaultAdminTransfer({
      account: system.other.account,
    });
    assert.equal(
      (await system.escrow.read.defaultAdmin()).toLowerCase(),
      system.other.account.address.toLowerCase(),
    );
  });

  it("preserves solvency across deterministic randomized settlements", async function () {
    let randomState = 0x6d2b79f5;
    const nextRandom = () => {
      randomState = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState);
      randomState ^= randomState + Math.imul(randomState ^ (randomState >>> 7), 61 | randomState);
      return (randomState ^ (randomState >>> 14)) >>> 0;
    };

    for (let iteration = 0; iteration < 12; iteration += 1) {
      const system = await deploySystem();
      const amount = BigInt(1 + (nextRandom() % 1_000_000));
      const { agreementId } = await createDirectEscrow(system, {
        listingTermsHash: hash(500 + iteration),
        amounts: [amount],
      });
      await verifyAndAccept(system, agreementId);
      await system.escrow.write.submitMilestone(
        [agreementId, 0, hash(600 + iteration)],
        { account: system.developer.account },
      );

      const action = nextRandom() % 3;
      if (action === 0) {
        await system.escrow.write.approveMilestone([agreementId, 0], {
          account: system.sponsor.account,
        });
      } else if (action === 1) {
        const milestone =
          await system.escrow.read.getMilestone([agreementId, 0]);
        await networkHelpers.time.increaseTo(
          Number(milestone.submittedAt) + milestone.reviewPeriod + 1,
        );
        await system.escrow.write.claimAfterReviewTimeout([agreementId, 0], {
          account: system.developer.account,
        });
      } else {
        await system.escrow.write.openDispute(
          [agreementId, 0, 1, hash(700 + iteration)],
          { account: system.developer.account },
        );
        const developerAmount = BigInt(nextRandom()) % (amount + 1n);
        await system.escrow.write.resolveDispute(
          [
            agreementId,
            0,
            developerAmount,
            amount - developerAmount,
            hash(800 + iteration),
          ],
          { account: system.arbiter.account },
        );
      }

      assert.equal(await system.escrow.read.accountingInvariantHolds(), true);
      const contractBalance = await (
        await viem.getPublicClient()
      ).getBalance({ address: system.escrow.address });
      assert.equal(
        contractBalance,
        (await system.escrow.read.totalLocked()) +
          (await system.escrow.read.totalClaimable()),
      );
    }
  });
});
