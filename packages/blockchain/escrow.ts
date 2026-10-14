import escrowAbiJson from "./abi/GidanMilestoneEscrowV1.json" with {
  type: "json",
};
import {
  decodeEventLog,
  getAddress,
  isAddressEqual,
  type Abi,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import {
  createGiwaFlashblocksClient,
  getGiwaRuntimeConfig,
  type GiwaRuntimeConfig,
} from "./config";

export const gidanEscrowAbi = escrowAbiJson as Abi;

export const GIDAN_ESCROW_EVENT_NAMES = [
  "EscrowCreated",
  "DeveloperAssigned",
  "AssignmentRejected",
  "AssignmentExpired",
  "DojangVerificationChecked",
  "AgreementAccepted",
  "AgreementCompleted",
  "MilestoneSubmitted",
  "RevisionRequested",
  "MilestoneApproved",
  "ReviewTimeoutClaimed",
  "DisputeOpened",
  "DisputeResolved",
  "FundsMadeClaimable",
  "FundsWithdrawn",
  "EscrowMarkedRefundable",
  "EscrowRefunded",
] as const;

export type GidanEscrowEventName =
  (typeof GIDAN_ESCROW_EVENT_NAMES)[number];

export type EscrowWriteIntent = {
  network: "GIWA Sepolia";
  chainId: 91342;
  contractAddress: Address;
  contractVersion: "GidanMilestoneEscrowV1";
  functionName: string;
  args: readonly unknown[];
  value?: bigint;
  expectedEvent: GidanEscrowEventName;
};

export type DecodedEscrowEvent = {
  eventName: GidanEscrowEventName;
  args: Record<string, unknown>;
  transactionHash: Hash;
  blockNumber: bigint;
  blockHash: Hash;
  logIndex: number;
};

export function createEscrowWriteIntent(
  input: Omit<
    EscrowWriteIntent,
    "network" | "chainId" | "contractAddress" | "contractVersion"
  >,
  config: GiwaRuntimeConfig = getGiwaRuntimeConfig(),
): EscrowWriteIntent {
  if (!config.escrowAddress) {
    throw new Error(
      "NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS is required for escrow writes.",
    );
  }

  return {
    network: "GIWA Sepolia",
    chainId: config.chainId,
    contractAddress: config.escrowAddress,
    contractVersion: "GidanMilestoneEscrowV1",
    ...input,
  };
}

export async function waitForVerifiedEscrowReceipt(input: {
  client: PublicClient;
  transactionHash: Hash;
  contractAddress: Address;
  expectedEvent: GidanEscrowEventName;
  expectedArgs?: Record<string, unknown>;
  confirmations?: number;
}) {
  const receipt = await input.client.waitForTransactionReceipt({
    hash: input.transactionHash,
    confirmations: input.confirmations ?? 1,
    timeout: 60_000,
  });

  return assertEscrowReceipt({
    receipt,
    contractAddress: input.contractAddress,
    expectedEvent: input.expectedEvent,
    expectedArgs: input.expectedArgs,
  });
}

export function assertEscrowReceipt(input: {
  receipt: TransactionReceipt;
  contractAddress: Address;
  expectedEvent: GidanEscrowEventName;
  expectedArgs?: Record<string, unknown>;
}) {
  if (input.receipt.status !== "success") {
    throw new Error("Escrow transaction reverted.");
  }

  const decodedEvents = decodeEscrowReceipt(
    input.receipt,
    input.contractAddress,
  );
  const matchingEvent = decodedEvents.find(
    (event) =>
      event.eventName === input.expectedEvent &&
      expectedArgumentsMatch(event.args, input.expectedArgs ?? {}),
  );

  if (!matchingEvent) {
    throw new Error(
      `Receipt is missing expected ${input.expectedEvent} event.`,
    );
  }

  return {
    receipt: input.receipt,
    event: matchingEvent,
  };
}

export function decodeEscrowReceipt(
  receipt: TransactionReceipt,
  contractAddress: Address,
) {
  const normalizedContract = getAddress(contractAddress);
  const events: DecodedEscrowEvent[] = [];

  for (const log of receipt.logs) {
    if (!isAddressEqual(log.address, normalizedContract)) {
      continue;
    }

    try {
      const decoded = decodeEventLog({
        abi: gidanEscrowAbi,
        data: log.data,
        topics: log.topics,
        strict: true,
      });

      if (!isGidanEscrowEventName(decoded.eventName)) {
        continue;
      }

      events.push({
        eventName: decoded.eventName,
        args: (decoded.args ?? {}) as Record<string, unknown>,
        transactionHash: receipt.transactionHash,
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash,
        logIndex: log.logIndex,
      });
    } catch {
      // Ignore logs from the approved contract that are outside the exported
      // ABI. They cannot drive GIDAN product state.
    }
  }

  return events;
}

export async function hasFlashblockPreconfirmation(
  transactionHash: Hash,
  client: PublicClient = createGiwaFlashblocksClient(),
) {
  try {
    const receipt = await client.getTransactionReceipt({
      hash: transactionHash,
    });

    return receipt.status === "success";
  } catch {
    return false;
  }
}

function expectedArgumentsMatch(
  actual: Record<string, unknown>,
  expected: Record<string, unknown>,
) {
  return Object.entries(expected).every(([key, expectedValue]) => {
    const actualValue = actual[key];

    if (
      typeof expectedValue === "string" &&
      typeof actualValue === "string"
    ) {
      if (
        expectedValue.startsWith("0x") &&
        actualValue.startsWith("0x")
      ) {
        return expectedValue.toLowerCase() === actualValue.toLowerCase();
      }
    }

    if (
      typeof expectedValue === "bigint" ||
      typeof actualValue === "bigint"
    ) {
      return String(expectedValue) === String(actualValue);
    }

    return Object.is(actualValue, expectedValue);
  });
}

export function bytes32(value: string) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error("Expected a bytes32 value.");
  }

  return value.toLowerCase() as Hex;
}

function isGidanEscrowEventName(
  value: unknown,
): value is GidanEscrowEventName {
  return (
    typeof value === "string" &&
    (GIDAN_ESCROW_EVENT_NAMES as readonly string[]).includes(value)
  );
}
