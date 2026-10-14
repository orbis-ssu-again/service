import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  encodeEventTopics,
  getAddress,
  isAddressEqual,
  recoverMessageAddress,
  type Address,
  type Log,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  assertSafeExecutionReceipt,
  assertSafeExecutionTransaction,
  matchSafeDisputeResolutions,
  SAFE_EXECUTION_ABI,
} from "../packages/blockchain/safe-execution";
import {
  getGiwaRuntimeConfig,
  GIWA_SEPOLIA_CHAIN_ID,
} from "../packages/blockchain/config";
import {
  dojangAssuranceDisplay,
  dojangVerifierAbi,
  readDojangVerification,
} from "../packages/blockchain/dojang";
import {
  assertEscrowReceipt,
  gidanEscrowAbi,
} from "../packages/blockchain/escrow";
import {
  buildSiweMessage,
  hashSiweNonce,
  SIWE_STATEMENT,
  SiweValidationError,
  verifySiweMessage,
} from "../packages/blockchain/siwe";
import {
  chainEventKey,
  decodeApprovedEscrowLog,
  deriveAgreementProjection,
} from "../packages/blockchain/indexer";
import { resolveUpIdForAddress } from "../packages/blockchain/up-id";
import {
  prepareAgreementAction,
  type AgreementActionContext,
} from "../packages/blockchain/agreement-actions";
import { validateGiwaE2eManifest } from "../scripts/lib/giwa-e2e-manifest.mjs";

const privateKey =
  "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const account = privateKeyToAccount(privateKey);
const now = new Date("2026-07-28T00:00:00.000Z");
const nonce = "0123456789abcdef0123456789abcdef";
const message = buildSiweMessage({
  domain: "gidan.example",
  address: account.address,
  statement: SIWE_STATEMENT,
  uri: "https://gidan.example/developer/wallet",
  chainId: GIWA_SEPOLIA_CHAIN_ID,
  nonce,
  issuedAt: now.toISOString(),
  expirationTime: new Date(now.getTime() + 5 * 60_000).toISOString(),
});

const agreementActionConfig = getGiwaRuntimeConfig({
  NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS:
    "0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9",
  NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID:
    "0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678",
  NEXT_PUBLIC_GIDAN_ESCROW_ADDRESS:
    "0x1111111111111111111111111111111111111111",
});

const agreementActionContext: AgreementActionContext = {
  role: "sponsor",
  state: "draft",
  sourceType: "direct_offer",
  onchainAgreementId:
    "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  sponsorAddress: account.address,
  developerAddress:
    "0x2222222222222222222222222222222222222222",
  listingTermsHash:
    "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  agreementTermsHash:
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  selectionDeadline: 1_800_000_000n,
  acceptanceDeadline: 1_700_000_000n,
  milestones: [
    {
      id: "milestone-1",
      index: 0,
      amountAtomic: 400n,
      dueAt: 1_900_000_000n,
      gracePeriodSeconds: 86_400,
      reviewPeriodSeconds: 86_400,
      acceptanceCriteriaHash:
        "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      state: "pending",
    },
    {
      id: "milestone-2",
      index: 1,
      amountAtomic: 600n,
      dueAt: 2_000_000_000n,
      gracePeriodSeconds: 86_400,
      reviewPeriodSeconds: 86_400,
      acceptanceCriteriaHash:
        "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      state: "pending",
    },
  ],
  currentMilestoneIndex: 0,
  callerAddress: account.address,
  claimableAmount: 0n,
};

test("verifies a bound, unexpired SIWE message and signature", async () => {
  const signature = await account.signMessage({ message });
  const result = await verifySiweMessage(
    message,
    signature,
    {
      domain: "gidan.example",
      uri: "https://gidan.example/developer/wallet",
      chainId: GIWA_SEPOLIA_CHAIN_ID,
      nonceHash: hashSiweNonce(nonce),
      now: new Date(now.getTime() + 60_000),
    },
    async ({ address, message: signedMessage, signature: signedSignature }) => {
      const recovered = await recoverMessageAddress({
        message: signedMessage,
        signature: signedSignature,
      });
      return isAddressEqual(recovered, address);
    },
  );

  assert.equal(result.address, account.address);
});

test("rejects SIWE replay context changes and expiry", async () => {
  const signature = await account.signMessage({ message });
  const verifier = async () => true;

  await assert.rejects(
    verifySiweMessage(
      message,
      signature,
      {
        domain: "attacker.example",
        uri: "https://gidan.example/developer/wallet",
        chainId: GIWA_SEPOLIA_CHAIN_ID,
        nonceHash: hashSiweNonce(nonce),
        now,
      },
      verifier,
    ),
    SiweValidationError,
  );

  await assert.rejects(
    verifySiweMessage(
      message,
      signature,
      {
        domain: "gidan.example",
        uri: "https://gidan.example/developer/wallet",
        chainId: GIWA_SEPOLIA_CHAIN_ID,
        nonceHash: hashSiweNonce(nonce),
        now: new Date(now.getTime() + 6 * 60_000),
      },
      verifier,
    ),
    /expired/,
  );
});

test("validates GIWA runtime configuration", () => {
  const config = getGiwaRuntimeConfig({
    NEXT_PUBLIC_GIWA_CHAIN_ID: "91342",
    NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS:
      "0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9",
    NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID:
      "0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678",
    NEXT_PUBLIC_GIWA_DOJANG_ASSURANCE: "testnet_faucet",
  });

  assert.equal(config.chainId, 91342);
  assert.equal(config.dojangAssurance, "testnet_faucet");
  assert.equal(config.escrowAddress, null);

  assert.throws(
    () =>
      getGiwaRuntimeConfig({
        NEXT_PUBLIC_GIWA_CHAIN_ID: "1",
        NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS:
          "0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9",
        NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID:
          "0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678",
      }),
    /only GIWA Sepolia/,
  );
});

test("prepares an exact full-deposit sponsor funding intent", () => {
  const prepared = prepareAgreementAction(
    agreementActionContext,
    { action: "fund_escrow" },
    agreementActionConfig,
  );
  const decoded = decodeFunctionData({
    abi: gidanEscrowAbi,
    data: prepared.calldata,
  });

  assert.equal(decoded.functionName, "createEscrow");
  assert.equal(prepared.intent.value, 1_000n);
  assert.equal(prepared.amountAtomic, 1_000n);
  assert.equal(prepared.intent.expectedEvent, "EscrowCreated");
  assert.deepEqual(prepared.expectedArgs, {
    agreementId: agreementActionContext.onchainAgreementId,
    sponsor: agreementActionContext.sponsorAddress,
    depositedAmount: "1000",
  });
});

test("rejects sponsor actions from a developer wallet", () => {
  assert.throws(
    () =>
      prepareAgreementAction(
        {
          ...agreementActionContext,
          role: "developer",
          callerAddress:
            agreementActionContext.developerAddress as Address,
        },
        { action: "fund_escrow" },
        agreementActionConfig,
      ),
    /Only the sponsor/,
  );
});

test("fixes withdrawal recipient to the authenticated party wallet", () => {
  const developerAddress =
    agreementActionContext.developerAddress as Address;
  const prepared = prepareAgreementAction(
    {
      ...agreementActionContext,
      role: "developer",
      state: "active",
      callerAddress: developerAddress,
      claimableAmount: 777n,
    },
    { action: "withdraw_payment" },
    agreementActionConfig,
  );
  const decoded = decodeFunctionData({
    abi: gidanEscrowAbi,
    data: prepared.calldata,
  });

  assert.equal(decoded.functionName, "withdrawFor");
  assert.deepEqual(decoded.args, [developerAddress]);
  assert.deepEqual(prepared.expectedArgs, {
    account: developerAddress,
  });
});

test("requires append-only evidence hashes for milestone actions", () => {
  assert.throws(
    () =>
      prepareAgreementAction(
        {
          ...agreementActionContext,
          role: "developer",
          state: "active",
          callerAddress:
            agreementActionContext.developerAddress as Address,
        },
        {
          action: "submit_milestone",
          milestoneIndex: 0,
        },
        agreementActionConfig,
      ),
    /evidence hash/,
  );
});

test("reads Dojang at one observed block and labels faucet assurance honestly", async () => {
  const blockHash =
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const client = {
    getBlock: async () => ({
      number: 1234n,
      hash: blockHash,
    }),
    readContract: async (input: {
      abi: typeof dojangVerifierAbi;
      blockNumber?: bigint;
    }) => {
      assert.equal(input.blockNumber, 1234n);
      return true;
    },
  } as unknown as PublicClient;

  const verification = await readDojangVerification(account.address, {
    client,
    config: getGiwaRuntimeConfig({
      NEXT_PUBLIC_GIWA_DOJANG_VERIFIER_ADDRESS:
        "0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9",
      NEXT_PUBLIC_GIWA_DOJANG_ATTESTER_ID:
        "0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678",
      NEXT_PUBLIC_GIWA_DOJANG_ASSURANCE: "testnet_faucet",
    }),
  });

  assert.equal(verification.isVerified, true);
  assert.equal(verification.observedBlockNumber, 1234n);
  assert.equal(
    dojangAssuranceDisplay(verification.assurance, true),
    "Dojang 테스트 검증",
  );
});

test("accepts up.id only after forward resolution matches the wallet", async () => {
  const client = {
    getEnsName: async () => "studentdev.up.id",
    getEnsAddress: async () => account.address,
  } as unknown as Parameters<typeof resolveUpIdForAddress>[1];

  const resolution = await resolveUpIdForAddress(
    account.address,
    client,
  );
  assert.equal(resolution?.name, "studentdev.up.id");
  assert.equal(resolution?.address, account.address);

  const mismatchClient = {
    getEnsName: async () => "studentdev.up.id",
    getEnsAddress: async () =>
      "0x1111111111111111111111111111111111111111" as Address,
  } as unknown as Parameters<typeof resolveUpIdForAddress>[1];
  assert.equal(
    await resolveUpIdForAddress(account.address, mismatchClient),
    null,
  );
});

test("requires a successful receipt from the configured contract with the expected event", () => {
  const contract = getAddress(
    "0x1111111111111111111111111111111111111111",
  );
  const agreementId =
    "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const listingTermsHash =
    "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
  const topics = encodeEventTopics({
    abi: gidanEscrowAbi,
    eventName: "EscrowCreated",
    args: {
      agreementId,
      sponsor: account.address,
      initialDeveloper:
        "0x2222222222222222222222222222222222222222",
    },
  });
  const data = encodeAbiParameters(
    [
      { type: "uint256" },
      { type: "uint8" },
      { type: "bytes32" },
    ],
    [1000n, 1, listingTermsHash],
  );
  const receipt = {
    status: "success",
    transactionHash:
      "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    blockHash:
      "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
    blockNumber: 42n,
    logs: [
      {
        address: contract,
        topics,
        data,
        logIndex: 0,
      },
    ],
  } as unknown as TransactionReceipt;

  const verified = assertEscrowReceipt({
    receipt,
    contractAddress: contract,
    expectedEvent: "EscrowCreated",
    expectedArgs: {
      agreementId,
      depositedAmount: 1000n,
    },
  });
  assert.equal(verified.event.eventName, "EscrowCreated");

  assert.throws(
    () =>
      assertEscrowReceipt({
        receipt,
        contractAddress:
          "0x3333333333333333333333333333333333333333",
        expectedEvent: "EscrowCreated",
      }),
    /missing expected/,
  );
});

test("indexes only approved escrow logs and derives idempotent projection changes", () => {
  const contract = getAddress(
    "0x1111111111111111111111111111111111111111",
  );
  const agreementId =
    "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const evidenceHash =
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const log = {
    address: contract,
    transactionHash:
      "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    blockHash:
      "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    blockNumber: 99n,
    logIndex: 3,
    topics: encodeEventTopics({
      abi: gidanEscrowAbi,
      eventName: "MilestoneSubmitted",
      args: {
        agreementId,
        milestoneIndex: 1,
        developer: account.address,
      },
    }),
    data: encodeAbiParameters(
      [{ type: "bytes32" }, { type: "uint32" }],
      [evidenceHash, 2],
    ),
  } as unknown as Log;

  const decoded = decodeApprovedEscrowLog(log, contract);
  assert.ok(decoded);
  assert.equal(
    chainEventKey(decoded),
    `${log.transactionHash}:3`,
  );
  assert.deepEqual(deriveAgreementProjection(decoded), {
    agreementId,
    milestoneIndex: 1,
    milestoneState: "submitted",
    submissionCount: 2,
  });

  assert.equal(
    decodeApprovedEscrowLog(
      log,
      "0x2222222222222222222222222222222222222222",
    ),
    null,
  );
});

test("keeps claimable and dispute-resolved milestone projections distinct", () => {
  const baseEvent = {
    agreementId:
      "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    contractAddress: getAddress(
      "0x1111111111111111111111111111111111111111",
    ),
    transactionHash:
      "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    blockNumber: 99n,
    blockHash:
      "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    logIndex: 3,
  } as const;

  for (const eventName of [
    "MilestoneApproved",
    "ReviewTimeoutClaimed",
  ] as const) {
    assert.deepEqual(
      deriveAgreementProjection({
        ...baseEvent,
        eventName,
        args: {
          agreementId: baseEvent.agreementId,
          milestoneIndex: 1,
        },
      }),
      {
        agreementId: baseEvent.agreementId,
        milestoneIndex: 1,
        milestoneState: "claimable",
      },
    );
  }

  assert.deepEqual(
    deriveAgreementProjection({
      ...baseEvent,
      eventName: "DisputeResolved",
      args: {
        agreementId: baseEvent.agreementId,
        milestoneIndex: 1,
      },
    }),
    {
      agreementId: baseEvent.agreementId,
      milestoneIndex: 1,
      milestoneState: "resolved",
    },
  );
});

test("validates the complete eight-scenario GIWA E2E evidence manifest", async () => {
  const manifest = JSON.parse(
    await readFile(
      "testnet/giwa-e2e-manifest.example.json",
      "utf8",
    ),
  );

  assert.equal(validateGiwaE2eManifest(manifest), manifest);
  assert.equal(manifest.scenarios.length, 8);
});

test("requires a reverted acceptance transaction for the Dojang failure scenario", async () => {
  const manifest = JSON.parse(
    await readFile(
      "testnet/giwa-e2e-manifest.example.json",
      "utf8",
    ),
  );
  const scenario = manifest.scenarios.find(
    (candidate: { name: string }) =>
      candidate.name === "pre_acceptance_dojang_failure",
  );
  scenario.transactions = scenario.transactions.filter(
    (transaction: { expectedStatus: string }) =>
      transaction.expectedStatus !== "reverted",
  );

  assert.throws(
    () => validateGiwaE2eManifest(manifest),
    /reverted accept_agreement/,
  );
});

test("requires exact agreement and milestone database expectations in E2E evidence", async () => {
  const manifest = JSON.parse(
    await readFile(
      "testnet/giwa-e2e-manifest.example.json",
      "utf8",
    ),
  );
  manifest.scenarios[0].expectedDatabase.milestones = [];

  assert.throws(
    () => validateGiwaE2eManifest(manifest),
    /milestone database states/,
  );
});

// --- Safe-executed escrow calls -------------------------------------------
//
// resolveDispute is onlyRole(ARBITER_ROLE) and the Safe holds that role, so the
// only transaction that can emit DisputeResolved wraps our calldata in
// execTransaction. These assert that the replacement checks are as tight as the
// from/to/input equality they stand in for.

const SAFE_ADDRESS = getAddress(
  "0x2b0e54acf1fcda0353ad6f3116c55cf0791b5eb1",
);
const ESCROW_ADDRESS = getAddress(
  "0xe370f81d5ee57662f92d5487edb0940ee1ea1eef",
);
const RESOLVE_CALLDATA = "0xdeadbeef" as const;

function safeExecutionInput(
  overrides: Partial<{
    to: Address;
    value: bigint;
    data: `0x${string}`;
    operation: number;
  }> = {},
) {
  return encodeFunctionData({
    abi: SAFE_EXECUTION_ABI,
    functionName: "execTransaction",
    args: [
      overrides.to ?? ESCROW_ADDRESS,
      overrides.value ?? 0n,
      overrides.data ?? RESOLVE_CALLDATA,
      overrides.operation ?? 0,
      0n,
      0n,
      0n,
      "0x0000000000000000000000000000000000000000",
      "0x0000000000000000000000000000000000000000",
      "0x",
    ],
  });
}

function safeTransaction(
  overrides: Partial<{
    from: Address;
    to: Address | null;
    input: `0x${string}`;
    value: bigint;
  }> = {},
) {
  return {
    from:
      overrides.from ??
      getAddress("0x6782f7010a98240f4b52e2529e51647d9ec2c6f6"),
    to: overrides.to === undefined ? SAFE_ADDRESS : overrides.to,
    input: overrides.input ?? safeExecutionInput(),
    value: overrides.value ?? 0n,
  };
}

const assertSafeCall = (
  transaction: ReturnType<typeof safeTransaction>,
) =>
  assertSafeExecutionTransaction({
    transaction,
    safeAddress: SAFE_ADDRESS,
    escrowAddress: ESCROW_ADDRESS,
    expectedCalldata: RESOLVE_CALLDATA,
  });

test("accepts a Safe execution that calls the escrow with the prepared calldata", () => {
  const result = assertSafeCall(safeTransaction());
  assert.equal(isAddressEqual(result.to, ESCROW_ADDRESS), true);
  assert.equal(result.data, RESOLVE_CALLDATA);
  assert.equal(result.operation, 0);
});

test("does not constrain who broadcasts a Safe execution", () => {
  // Any owner or relayer may pay for gas. The Safe's threshold approval is the
  // authority, not the sender.
  assert.doesNotThrow(() =>
    assertSafeCall(
      safeTransaction({
        from: getAddress("0x1111111111111111111111111111111111111111"),
      }),
    ),
  );
});

test("rejects a Safe execution that is not addressed to the configured Safe", () => {
  assert.throws(
    () => assertSafeCall(safeTransaction({ to: ESCROW_ADDRESS })),
    /설정된 Safe를 호출하지 않았습니다/,
  );
});

test("rejects a Safe execution whose inner call target is not the escrow", () => {
  assert.throws(
    () =>
      assertSafeCall(
        safeTransaction({
          input: safeExecutionInput({
            to: getAddress("0x2222222222222222222222222222222222222222"),
          }),
        }),
      ),
    /승인된 에스크로가 아닌 주소/,
  );
});

test("rejects a Safe execution that uses DELEGATECALL", () => {
  // operation 1 would run `data` in the Safe's own storage context, which is a
  // completely different action from the one that was reviewed.
  assert.throws(
    () =>
      assertSafeCall(
        safeTransaction({ input: safeExecutionInput({ operation: 1 }) }),
      ),
    /DELEGATECALL/,
  );
});

test("rejects a Safe execution whose calldata differs by one byte", () => {
  assert.throws(
    () =>
      assertSafeCall(
        safeTransaction({
          input: safeExecutionInput({ data: "0xdeadbeee" }),
        }),
      ),
    /calldata가 준비된 요청과 다릅니다/,
  );
});

test("rejects a Safe execution that moves ETH", () => {
  assert.throws(
    () =>
      assertSafeCall(
        safeTransaction({ input: safeExecutionInput({ value: 1n }) }),
      ),
    /0이 아닌 ETH를 에스크로로/,
  );
  assert.throws(
    () => assertSafeCall(safeTransaction({ value: 1n })),
    /0이 아닌 ETH를 전송했습니다/,
  );
});

test("rejects a transaction that is not an execTransaction call", () => {
  assert.throws(
    () => assertSafeCall(safeTransaction({ input: RESOLVE_CALLDATA })),
    /execTransaction 호출이 아닙니다/,
  );
});

function safeReceipt(eventName: "ExecutionSuccess" | "ExecutionFailure" | null) {
  const logs = eventName
    ? [
        {
          address: SAFE_ADDRESS,
          topics: encodeEventTopics({
            abi: SAFE_EXECUTION_ABI,
            eventName,
            args: {},
          }),
          data: encodeAbiParameters(
            [{ type: "bytes32" }, { type: "uint256" }],
            [`0x${"11".repeat(32)}`, 0n],
          ),
        } as unknown as Log,
      ]
    : [];
  return { status: "success", logs } as unknown as TransactionReceipt;
}

test("requires the Safe to report ExecutionSuccess", () => {
  assert.doesNotThrow(() =>
    assertSafeExecutionReceipt({
      receipt: safeReceipt("ExecutionSuccess"),
      safeAddress: SAFE_ADDRESS,
    }),
  );

  // With a non-zero safeTxGas the Safe swallows an inner revert and the outer
  // transaction still succeeds, so the receipt status alone proves nothing.
  assert.throws(
    () =>
      assertSafeExecutionReceipt({
        receipt: safeReceipt("ExecutionFailure"),
        safeAddress: SAFE_ADDRESS,
      }),
    /실행 실패를 기록했습니다/,
  );
  assert.throws(
    () =>
      assertSafeExecutionReceipt({
        receipt: safeReceipt(null),
        safeAddress: SAFE_ADDRESS,
      }),
    /ExecutionSuccess 이벤트가 없습니다/,
  );
});

// --- Safe dispute resolution binding --------------------------------------
//
// Nothing in the product ever learns the Safe execution hash: the administrator
// signs in the Safe UI, possibly hours later. The indexer therefore has to
// attach the confirmed DisputeResolved event to the intent that asked for it,
// matching on the resolutionHash the escrow emits.

function resolvedEvent(resolutionHash: string, index = 0) {
  return {
    eventName: "DisputeResolved",
    args: { resolutionHash },
    transactionHash: `0x${"ab".repeat(32)}`,
    blockNumber: 32087500n + BigInt(index),
    blockHash: `0x${"cd".repeat(32)}`,
  };
}

test("binds a Safe dispute resolution to the intent with the same resolutionHash", () => {
  const resolutionHash = `0x${"7f".repeat(32)}`;
  const bindings = matchSafeDisputeResolutions(
    [resolvedEvent(resolutionHash)],
    [
      {
        id: "other-intent",
        expected_event_args: { resolutionHash: `0x${"01".repeat(32)}` },
      },
      { id: "target-intent", expected_event_args: { resolutionHash } },
    ],
  );

  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].id, "target-intent");
  assert.equal(bindings[0].transactionHash, `0x${"ab".repeat(32)}`);
  // The E2E audit compares both against the receipt.
  assert.equal(bindings[0].blockNumber, "32087500");
  assert.equal(bindings[0].blockHash, `0x${"cd".repeat(32)}`);
});

test("matches a resolutionHash regardless of hex casing", () => {
  const stored = `0x${"7F".repeat(32)}`;
  const bindings = matchSafeDisputeResolutions(
    [resolvedEvent(`0x${"7f".repeat(32)}`)],
    [{ id: "target-intent", expected_event_args: { resolutionHash: stored } }],
  );
  assert.equal(bindings.length, 1);
});

test("does not bind a dispute resolution to an unrelated intent", () => {
  const bindings = matchSafeDisputeResolutions(
    [resolvedEvent(`0x${"7f".repeat(32)}`)],
    [
      {
        id: "other-intent",
        expected_event_args: { resolutionHash: `0x${"01".repeat(32)}` },
      },
    ],
  );
  assert.deepEqual(bindings, []);
});

test("ignores events that are not a dispute resolution", () => {
  const bindings = matchSafeDisputeResolutions(
    [{ ...resolvedEvent(`0x${"7f".repeat(32)}`), eventName: "DisputeOpened" }],
    [
      {
        id: "target-intent",
        expected_event_args: { resolutionHash: `0x${"7f".repeat(32)}` },
      },
    ],
  );
  assert.deepEqual(bindings, []);
});

test("tolerates an intent with no stored resolutionHash", () => {
  const bindings = matchSafeDisputeResolutions(
    [resolvedEvent(`0x${"7f".repeat(32)}`)],
    [
      { id: "malformed", expected_event_args: null },
      { id: "also-malformed", expected_event_args: { resolutionHash: 42 } },
    ],
  );
  assert.deepEqual(bindings, []);
});

test("binds each intent at most once", () => {
  const resolutionHash = `0x${"7f".repeat(32)}`;
  const bindings = matchSafeDisputeResolutions(
    [resolvedEvent(resolutionHash, 0), resolvedEvent(resolutionHash, 1)],
    [{ id: "target-intent", expected_event_args: { resolutionHash } }],
  );
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].blockNumber, "32087500");
});
