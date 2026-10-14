import {
  encodeFunctionData,
  getAddress,
  hexToBigInt,
  isHash,
  numberToHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import {
  createEscrowWriteIntent,
  gidanEscrowAbi,
  type EscrowWriteIntent,
} from "./escrow";
import type { GiwaRuntimeConfig } from "./config";

export type AgreementPartyRole = "sponsor" | "developer";

export type AgreementAction =
  | "fund_escrow"
  | "assign_developer"
  | "reject_assignment"
  | "expire_assignment"
  | "accept_agreement"
  | "submit_milestone"
  | "request_revision"
  | "approve_milestone"
  | "claim_review_timeout"
  | "open_dispute"
  | "mark_refundable"
  | "refund_payment"
  | "withdraw_payment";

export type AgreementActionMilestone = {
  id: string;
  index: number;
  amountAtomic: bigint;
  dueAt: bigint;
  gracePeriodSeconds: number;
  reviewPeriodSeconds: number;
  acceptanceCriteriaHash: Hex;
  state: string;
};

export type AgreementActionContext = {
  role: AgreementPartyRole;
  state: string;
  sourceType: "direct_offer" | "open_rfp";
  onchainAgreementId: Hex;
  sponsorAddress: Address;
  developerAddress: Address | null;
  listingTermsHash: Hex;
  agreementTermsHash: Hex | null;
  selectionDeadline: bigint;
  acceptanceDeadline: bigint | null;
  milestones: AgreementActionMilestone[];
  currentMilestoneIndex: number;
  callerAddress: Address;
  claimableAmount: bigint;
};

export type AgreementActionRequest = {
  action: AgreementAction;
  milestoneIndex?: number;
  evidenceHash?: Hex;
  reasonHash?: Hex;
  reasonCode?: number;
};

export type PreparedAgreementAction = {
  intent: EscrowWriteIntent;
  calldata: Hex;
  amountAtomic: bigint;
  expectedArgs: Record<string, string | number>;
  milestoneId: string | null;
  preview: {
    network: "GIWA Sepolia";
    contractAddress: Address;
    contractVersion: "GidanMilestoneEscrowV1";
    action: AgreementAction;
    callerAddress: Address;
    counterpartyAddress: Address | null;
    amountAtomic: string;
    expectedEvent: string;
  };
};

export function prepareAgreementAction(
  context: AgreementActionContext,
  request: AgreementActionRequest,
  config: GiwaRuntimeConfig,
): PreparedAgreementAction {
  const agreementId = requiredHash(
    context.onchainAgreementId,
    "agreement ID",
  );
  const callerAddress = getAddress(context.callerAddress);
  const totalAmount = context.milestones.reduce(
    (sum, milestone) => sum + milestone.amountAtomic,
    0n,
  );
  const milestone =
    request.milestoneIndex === undefined
      ? null
      : context.milestones.find(
          (candidate) => candidate.index === request.milestoneIndex,
        ) ?? null;
  let functionName: string;
  let args: readonly unknown[];
  let value: bigint | undefined;
  let amountAtomic = totalAmount;
  let expectedEvent: EscrowWriteIntent["expectedEvent"];
  let expectedArgs: Record<string, string | number> = {
    agreementId,
  };

  switch (request.action) {
    case "fund_escrow": {
      requireRole(context, "sponsor");
      requireState(context, ["draft", "funding_submitted"]);
      if (totalAmount <= 0n) {
        throw new Error("Escrow deposit must be positive.");
      }
      const directOffer = context.sourceType === "direct_offer";
      if (
        directOffer &&
        (!context.developerAddress ||
          !context.agreementTermsHash ||
          !context.acceptanceDeadline)
      ) {
        throw new Error("Direct offer assignment is incomplete.");
      }

      functionName = "createEscrow";
      args = [
        {
          agreementId,
          initialDeveloper: directOffer
            ? context.developerAddress
            : zeroAddress,
          listingTermsHash: context.listingTermsHash,
          agreementTermsHash: directOffer
            ? context.agreementTermsHash
            : zeroHash,
          selectionDeadline: context.selectionDeadline,
          acceptanceDeadline: directOffer
            ? context.acceptanceDeadline
            : 0n,
        },
        context.milestones.map((candidate) => ({
          amount: candidate.amountAtomic,
          dueAt: candidate.dueAt,
          gracePeriod: candidate.gracePeriodSeconds,
          reviewPeriod: candidate.reviewPeriodSeconds,
          acceptanceCriteriaHash:
            candidate.acceptanceCriteriaHash,
        })),
      ];
      value = totalAmount;
      expectedEvent = "EscrowCreated";
      expectedArgs = {
        ...expectedArgs,
        sponsor: context.sponsorAddress,
        depositedAmount: totalAmount.toString(),
      };
      break;
    }
    case "assign_developer":
      requireRole(context, "sponsor");
      requireState(context, ["funded_unassigned"]);
      if (
        !context.developerAddress ||
        !context.agreementTermsHash ||
        !context.acceptanceDeadline
      ) {
        throw new Error("Selected developer agreement is incomplete.");
      }
      functionName = "assignDeveloper";
      args = [
        agreementId,
        context.developerAddress,
        context.agreementTermsHash,
        context.acceptanceDeadline,
      ];
      expectedEvent = "DeveloperAssigned";
      expectedArgs = {
        ...expectedArgs,
        developer: context.developerAddress,
        agreementTermsHash: context.agreementTermsHash,
        acceptanceDeadline: context.acceptanceDeadline.toString(),
      };
      break;
    case "reject_assignment":
      requireRole(context, "developer");
      requireState(context, ["assigned"]);
      functionName = "rejectAssignment";
      args = [agreementId];
      expectedEvent = "AssignmentRejected";
      break;
    case "expire_assignment":
      requireState(context, ["assigned"]);
      functionName = "expireAssignment";
      args = [agreementId];
      expectedEvent = "AssignmentExpired";
      break;
    case "accept_agreement":
      requireRole(context, "developer");
      requireState(context, ["assigned"]);
      functionName = "acceptAgreement";
      args = [agreementId];
      expectedEvent = "AgreementAccepted";
      expectedArgs = {
        ...expectedArgs,
        developer: callerAddress,
      };
      break;
    case "submit_milestone":
      requireRole(context, "developer");
      requireState(context, ["active"]);
      requireCurrentMilestone(context, milestone, [
        "pending",
        "revision_requested",
      ]);
      functionName = "submitMilestone";
      args = [
        agreementId,
        milestone.index,
        requiredHash(request.evidenceHash, "evidence hash"),
      ];
      amountAtomic = milestone.amountAtomic;
      expectedEvent = "MilestoneSubmitted";
      expectedArgs = {
        ...expectedArgs,
        milestoneIndex: milestone.index,
        developer: callerAddress,
      };
      break;
    case "request_revision":
      requireRole(context, "sponsor");
      requireState(context, ["active"]);
      requireCurrentMilestone(context, milestone, ["submitted"]);
      functionName = "requestRevision";
      args = [
        agreementId,
        milestone.index,
        requiredHash(request.reasonHash, "revision reason hash"),
      ];
      amountAtomic = milestone.amountAtomic;
      expectedEvent = "RevisionRequested";
      expectedArgs = {
        ...expectedArgs,
        milestoneIndex: milestone.index,
      };
      break;
    case "approve_milestone":
      requireRole(context, "sponsor");
      requireState(context, ["active"]);
      requireCurrentMilestone(context, milestone, ["submitted"]);
      functionName = "approveMilestone";
      args = [agreementId, milestone.index];
      amountAtomic = milestone.amountAtomic;
      expectedEvent = "MilestoneApproved";
      expectedArgs = {
        ...expectedArgs,
        milestoneIndex: milestone.index,
      };
      break;
    case "claim_review_timeout":
      requireRole(context, "developer");
      requireState(context, ["active"]);
      requireCurrentMilestone(context, milestone, ["submitted"]);
      functionName = "claimAfterReviewTimeout";
      args = [agreementId, milestone.index];
      amountAtomic = milestone.amountAtomic;
      expectedEvent = "ReviewTimeoutClaimed";
      expectedArgs = {
        ...expectedArgs,
        milestoneIndex: milestone.index,
      };
      break;
    case "open_dispute": {
      requireState(context, ["active"]);
      requireCurrentMilestone(context, milestone, [
        "pending",
        "submitted",
        "revision_requested",
      ]);
      const reasonCode = request.reasonCode;
      if (
        !Number.isSafeInteger(reasonCode) ||
        !reasonCode ||
        reasonCode < 1 ||
        reasonCode > 255
      ) {
        throw new Error("Dispute reason code must be between 1 and 255.");
      }
      functionName = "openDispute";
      args = [
        agreementId,
        milestone.index,
        reasonCode,
        requiredHash(request.evidenceHash, "dispute evidence hash"),
      ];
      amountAtomic = milestone.amountAtomic;
      expectedEvent = "DisputeOpened";
      expectedArgs = {
        ...expectedArgs,
        milestoneIndex: milestone.index,
        opener: callerAddress,
      };
      break;
    }
    case "mark_refundable":
      requireRole(context, "sponsor");
      requireState(context, ["funded_unassigned", "assigned"]);
      functionName = "markUnassignedRefundable";
      args = [agreementId];
      expectedEvent = "EscrowMarkedRefundable";
      break;
    case "refund_payment":
      requireRole(context, "sponsor");
      requireState(context, ["refundable"]);
      functionName = "claimUnassignedRefund";
      args = [agreementId];
      expectedEvent = "EscrowRefunded";
      break;
    case "withdraw_payment":
      if (context.claimableAmount <= 0n) {
        throw new Error("No claimable balance is available.");
      }
      functionName = "withdrawFor";
      args = [callerAddress];
      amountAtomic = context.claimableAmount;
      expectedEvent = "FundsWithdrawn";
      expectedArgs = {
        account: callerAddress,
      };
      break;
    default:
      throw new Error("Unsupported agreement action.");
  }

  const intent = createEscrowWriteIntent(
    {
      functionName,
      args,
      value,
      expectedEvent,
    },
    config,
  );
  const calldata = encodeFunctionData({
    abi: gidanEscrowAbi,
    functionName,
    args,
  });
  const counterpartyAddress =
    context.role === "sponsor"
      ? context.developerAddress
      : context.sponsorAddress;

  return {
    intent,
    calldata,
    amountAtomic,
    expectedArgs,
    milestoneId: milestone?.id ?? null,
    preview: {
      network: intent.network,
      contractAddress: intent.contractAddress,
      contractVersion: intent.contractVersion,
      action: request.action,
      callerAddress,
      counterpartyAddress,
      amountAtomic: amountAtomic.toString(),
      expectedEvent,
    },
  };
}

export function transactionValueHex(value?: bigint) {
  return value && value > 0n ? numberToHex(value) : undefined;
}

export function jsonSafeWriteIntent(intent: EscrowWriteIntent) {
  return {
    ...intent,
    args: toJsonSafe(intent.args),
    value: intent.value?.toString() ?? null,
  };
}

function requireRole(
  context: AgreementActionContext,
  expected: AgreementPartyRole,
) {
  if (context.role !== expected) {
    throw new Error(`Only the ${expected} can perform this action.`);
  }
}

function requireState(
  context: AgreementActionContext,
  allowed: string[],
) {
  if (!allowed.includes(context.state)) {
    throw new Error("Agreement state does not allow this action.");
  }
}

function requireCurrentMilestone(
  context: AgreementActionContext,
  milestone: AgreementActionMilestone | null,
  allowedStates: string[],
): asserts milestone is AgreementActionMilestone {
  if (
    !milestone ||
    milestone.index !== context.currentMilestoneIndex ||
    !allowedStates.includes(milestone.state)
  ) {
    throw new Error("Milestone state does not allow this action.");
  }
}

function requiredHash(value: string | undefined, label: string) {
  if (!value || !isHash(value) || hexToBigInt(value) === 0n) {
    throw new Error(`${label} must be a non-zero bytes32 value.`);
  }

  return value.toLowerCase() as Hex;
}

function toJsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(toJsonSafe);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        toJsonSafe(nested),
      ]),
    );
  }
  return value;
}
