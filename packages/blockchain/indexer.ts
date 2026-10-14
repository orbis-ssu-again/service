import {
  decodeEventLog,
  isAddressEqual,
  type Address,
  type Hash,
  type Hex,
  type Log,
} from "viem";
import {
  GIDAN_ESCROW_EVENT_NAMES,
  gidanEscrowAbi,
  type GidanEscrowEventName,
} from "./escrow";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | JsonValue[]
  | { [key: string]: JsonValue };

export type IndexedEscrowEvent = {
  eventName: GidanEscrowEventName;
  args: Record<string, JsonValue>;
  contractAddress: Address;
  transactionHash: Hash;
  blockNumber: bigint;
  blockHash: Hash;
  logIndex: number;
};

export type AgreementProjectionMutation = {
  agreementId: Hex;
  agreementState?: string;
  milestoneIndex?: number;
  milestoneState?: string;
  submissionCount?: number;
  lifecycleTimestamp?:
    | "funded_at"
    | "accepted_at"
    | "completed_at"
    | "refunded_at";
};

export function decodeApprovedEscrowLog(
  log: Log,
  approvedContract: Address,
): IndexedEscrowEvent | null {
  if (
    !isAddressEqual(log.address, approvedContract) ||
    !log.transactionHash ||
    !log.blockHash ||
    log.blockNumber === null ||
    log.logIndex === null
  ) {
    return null;
  }

  try {
    const decoded = decodeEventLog({
      abi: gidanEscrowAbi,
      topics: log.topics,
      data: log.data,
      strict: true,
    });

    if (!isGidanEscrowEventName(decoded.eventName)) {
      return null;
    }

    return {
      eventName: decoded.eventName,
      args: toJsonValue(decoded.args ?? {}) as Record<string, JsonValue>,
      contractAddress: approvedContract,
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber,
      blockHash: log.blockHash,
      logIndex: log.logIndex,
    };
  } catch {
    return null;
  }
}

export function chainEventKey(
  event: Pick<IndexedEscrowEvent, "transactionHash" | "logIndex">,
) {
  return `${event.transactionHash.toLowerCase()}:${event.logIndex}`;
}

export function deriveAgreementProjection(
  event: IndexedEscrowEvent,
): AgreementProjectionMutation | null {
  const agreementId = event.args.agreementId;
  if (
    typeof agreementId !== "string" ||
    !/^0x[0-9a-fA-F]{64}$/.test(agreementId)
  ) {
    return null;
  }

  const base = {
    agreementId: agreementId.toLowerCase() as Hex,
  };
  const milestoneIndex = numberArgument(event.args.milestoneIndex);

  switch (event.eventName) {
    case "EscrowCreated": {
      const initialDeveloper = event.args.initialDeveloper;
      const hasDeveloper =
        typeof initialDeveloper === "string" &&
        initialDeveloper.toLowerCase() !==
          "0x0000000000000000000000000000000000000000";
      return {
        ...base,
        agreementState: hasDeveloper
          ? "assigned"
          : "funded_unassigned",
        lifecycleTimestamp: "funded_at",
      };
    }
    case "DeveloperAssigned":
      return { ...base, agreementState: "assigned" };
    case "AssignmentRejected":
    case "AssignmentExpired":
      return { ...base, agreementState: "funded_unassigned" };
    case "AgreementAccepted":
      return {
        ...base,
        agreementState: "active",
        lifecycleTimestamp: "accepted_at",
      };
    case "AgreementCompleted":
      return {
        ...base,
        agreementState: "completed",
        lifecycleTimestamp: "completed_at",
      };
    case "EscrowMarkedRefundable":
      return { ...base, agreementState: "refundable" };
    case "EscrowRefunded":
      return {
        ...base,
        agreementState: "refunded",
        lifecycleTimestamp: "refunded_at",
      };
    case "MilestoneSubmitted":
      return {
        ...base,
        milestoneIndex,
        milestoneState: "submitted",
        submissionCount: numberArgument(event.args.submissionCount),
      };
    case "RevisionRequested":
      return {
        ...base,
        milestoneIndex,
        milestoneState: "revision_requested",
      };
    case "DisputeOpened":
      return {
        ...base,
        milestoneIndex,
        milestoneState: "disputed",
      };
    case "MilestoneApproved":
    case "ReviewTimeoutClaimed":
      return {
        ...base,
        milestoneIndex,
        milestoneState: "claimable",
      };
    case "DisputeResolved":
      return {
        ...base,
        milestoneIndex,
        milestoneState: "resolved",
      };
    default:
      return base;
  }
}

function numberArgument(value: JsonValue | undefined) {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : undefined;
  }

  return undefined;
}

export function toJsonValue(value: unknown): JsonValue {
  if (typeof value === "bigint") {
    return value.toString();
  }

  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map(toJsonValue);
  }

  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        key,
        toJsonValue(nested),
      ]),
    );
  }

  return String(value);
}

function isGidanEscrowEventName(
  value: unknown,
): value is GidanEscrowEventName {
  return (
    typeof value === "string" &&
    (GIDAN_ESCROW_EVENT_NAMES as readonly string[]).includes(value)
  );
}
