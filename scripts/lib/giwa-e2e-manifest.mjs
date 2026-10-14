import { getAddress, isAddress, isHash } from "viem";

export const REQUIRED_GIWA_E2E_SCENARIOS = [
  "direct_offer_two_milestones",
  "open_rfp_complete",
  "open_rfp_unselected_refund",
  "revision_and_resubmission",
  "sponsor_inactivity_timeout",
  "safe_split_dispute",
  "pre_acceptance_dojang_failure",
  "post_acceptance_dojang_revocation_settlement",
];

const REQUIRED_EVENT_COUNTS = {
  direct_offer_two_milestones: {
    EscrowCreated: 1,
    AgreementAccepted: 1,
    MilestoneApproved: 2,
    FundsWithdrawn: 2,
  },
  open_rfp_complete: {
    EscrowCreated: 1,
    DeveloperAssigned: 1,
    AgreementAccepted: 1,
    AgreementCompleted: 1,
    FundsWithdrawn: 1,
  },
  open_rfp_unselected_refund: {
    EscrowCreated: 1,
    EscrowMarkedRefundable: 1,
    EscrowRefunded: 1,
    FundsWithdrawn: 1,
  },
  revision_and_resubmission: {
    MilestoneSubmitted: 2,
    RevisionRequested: 1,
    MilestoneApproved: 1,
  },
  sponsor_inactivity_timeout: {
    MilestoneSubmitted: 1,
    ReviewTimeoutClaimed: 1,
  },
  safe_split_dispute: {
    DisputeOpened: 1,
    DisputeResolved: 1,
    FundsWithdrawn: 2,
  },
  pre_acceptance_dojang_failure: {
    EscrowCreated: 1,
  },
  post_acceptance_dojang_revocation_settlement: {
    AgreementAccepted: 1,
    MilestoneApproved: 1,
    FundsWithdrawn: 1,
  },
};

const AGREEMENT_STATES = new Set([
  "draft",
  "funding_submitted",
  "funded_unassigned",
  "assigned",
  "active",
  "completed",
  "refundable",
  "refunded",
  "failed",
]);

const MILESTONE_STATES = new Set([
  "pending",
  "submitted",
  "revision_requested",
  "claimable",
  "disputed",
  "resolved",
]);

const TRANSACTION_ACTIONS = new Set([
  "fund_escrow",
  "assign_developer",
  "reject_assignment",
  "expire_assignment",
  "accept_agreement",
  "submit_milestone",
  "request_revision",
  "approve_milestone",
  "claim_review_timeout",
  "open_dispute",
  "resolve_dispute",
  "mark_refundable",
  "refund_payment",
  "withdraw_payment",
]);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/i;
const UINT_PATTERN = /^(0|[1-9][0-9]*)$/;

export function validateGiwaE2eManifest(manifest) {
  assertObject(manifest, "E2E manifest");
  if (manifest.chainId !== 91342) {
    throw new Error("E2E manifest must target GIWA Sepolia chain ID 91342.");
  }
  if (!isAddress(manifest.contractAddress)) {
    throw new Error("E2E manifest contractAddress must be an EVM address.");
  }
  if (!COMMIT_PATTERN.test(manifest.sourceCommit ?? "")) {
    throw new Error("E2E manifest sourceCommit must be a 40-character Git SHA.");
  }
  assertAccounting(manifest.expectedAccounting);

  if (
    !Array.isArray(manifest.scenarios) ||
    manifest.scenarios.length !== REQUIRED_GIWA_E2E_SCENARIOS.length
  ) {
    throw new Error(
      `E2E manifest must contain exactly ${REQUIRED_GIWA_E2E_SCENARIOS.length} scenarios.`,
    );
  }

  const names = new Set();
  const hashes = new Set();
  const agreementIds = new Set();
  for (const scenario of manifest.scenarios) {
    validateScenario(scenario, names, hashes, agreementIds);
  }
  for (const name of REQUIRED_GIWA_E2E_SCENARIOS) {
    if (!names.has(name)) {
      throw new Error(`E2E manifest is missing scenario: ${name}`);
    }
  }

  return manifest;
}

function validateScenario(scenario, names, hashes, agreementIds) {
  assertObject(scenario, "Scenario");
  if (!REQUIRED_GIWA_E2E_SCENARIOS.includes(scenario.name)) {
    throw new Error(`Unknown E2E scenario: ${String(scenario.name)}`);
  }
  if (names.has(scenario.name)) {
    throw new Error(`Duplicate E2E scenario: ${scenario.name}`);
  }
  names.add(scenario.name);

  const expectedDatabase = scenario.expectedDatabase;
  assertObject(expectedDatabase, `${scenario.name}.expectedDatabase`);
  if (!UUID_PATTERN.test(expectedDatabase.agreementRecordId ?? "")) {
    throw new Error(
      `${scenario.name}.expectedDatabase.agreementRecordId must be a UUID.`,
    );
  }
  if (agreementIds.has(expectedDatabase.agreementRecordId)) {
    throw new Error(
      `${scenario.name} reuses an agreementRecordId from another scenario.`,
    );
  }
  agreementIds.add(expectedDatabase.agreementRecordId);
  if (!isHash(expectedDatabase.onchainAgreementId)) {
    throw new Error(
      `${scenario.name}.expectedDatabase.onchainAgreementId must be bytes32.`,
    );
  }
  if (!AGREEMENT_STATES.has(expectedDatabase.agreementState)) {
    throw new Error(`${scenario.name} has an invalid agreementState.`);
  }
  if (
    !Array.isArray(expectedDatabase.milestones) ||
    expectedDatabase.milestones.length === 0
  ) {
    throw new Error(`${scenario.name} must declare milestone database states.`);
  }
  const milestoneIndexes = new Set();
  for (const milestone of expectedDatabase.milestones) {
    assertObject(milestone, `${scenario.name} milestone`);
    if (
      !Number.isInteger(milestone.index) ||
      milestone.index < 0 ||
      milestone.index > 4 ||
      milestoneIndexes.has(milestone.index)
    ) {
      throw new Error(`${scenario.name} has an invalid milestone index.`);
    }
    milestoneIndexes.add(milestone.index);
    if (!MILESTONE_STATES.has(milestone.state)) {
      throw new Error(`${scenario.name} has an invalid milestone state.`);
    }
  }

  if (
    !Array.isArray(scenario.transactions) ||
    scenario.transactions.length === 0
  ) {
    throw new Error(`${scenario.name} has no transaction evidence.`);
  }
  const expectedEventCounts = {};
  const expectedWithdrawals = new Map();
  for (const transaction of scenario.transactions) {
    validateTransaction(scenario.name, transaction, hashes);
    for (const event of transaction.expectedEvents ?? []) {
      expectedEventCounts[event.name] =
        (expectedEventCounts[event.name] ?? 0) + 1;
      if (event.name === "FundsWithdrawn") {
        if (
          !isAddress(event.args?.account) ||
          typeof event.args?.amount !== "string"
        ) {
          throw new Error(
            `${scenario.name} FundsWithdrawn must declare account and amount args.`,
          );
        }
        assertUintString(
          event.args.amount,
          `${scenario.name} FundsWithdrawn amount`,
        );
        const account = getAddress(event.args.account);
        expectedWithdrawals.set(
          account,
          (expectedWithdrawals.get(account) ?? 0n) +
            BigInt(event.args.amount),
        );
      }
    }
  }

  for (const [eventName, count] of Object.entries(
    REQUIRED_EVENT_COUNTS[scenario.name],
  )) {
    if ((expectedEventCounts[eventName] ?? 0) < count) {
      throw new Error(
        `${scenario.name} must prove ${count} ${eventName} event(s).`,
      );
    }
  }

  if (scenario.name === "pre_acceptance_dojang_failure") {
    const failedAcceptance = scenario.transactions.some(
      (transaction) =>
        transaction.expectedStatus === "reverted" &&
        transaction.expectedAction === "accept_agreement",
    );
    if (!failedAcceptance) {
      throw new Error(
        "pre_acceptance_dojang_failure must prove a reverted accept_agreement transaction.",
      );
    }
    validateDojangCheck(scenario, null);
    if (
      scenario.dojangCheck
        .expectedIntentSnapshotVerification !== true
    ) {
      throw new Error(
        "pre_acceptance_dojang_failure must retain the verified preparation snapshot.",
      );
    }
  } else if (
    scenario.name ===
    "post_acceptance_dojang_revocation_settlement"
  ) {
    validateDojangCheck(scenario, true);
  } else if (
    scenario.transactions.some(
      (transaction) => transaction.expectedStatus === "reverted",
    )
  ) {
    throw new Error(
      `${scenario.name} must not contain an unexpected reverted transaction.`,
    );
  }

  if (
    !Array.isArray(scenario.balanceChecks) ||
    scenario.balanceChecks.length === 0
  ) {
    throw new Error(`${scenario.name} must declare account balance checks.`);
  }
  const accounts = new Set();
  for (const balance of scenario.balanceChecks) {
    assertObject(balance, `${scenario.name} balance check`);
    if (!isAddress(balance.account)) {
      throw new Error(`${scenario.name} has an invalid balance account.`);
    }
    const account = getAddress(balance.account);
    if (accounts.has(account)) {
      throw new Error(`${scenario.name} has a duplicate balance account.`);
    }
    accounts.add(account);
    assertUintString(
      balance.expectedClaimableWei,
      `${scenario.name}.expectedClaimableWei`,
    );
    assertUintString(
      balance.expectedWithdrawnWei,
      `${scenario.name}.expectedWithdrawnWei`,
    );
    if (
      (expectedWithdrawals.get(account) ?? 0n).toString() !==
      balance.expectedWithdrawnWei
    ) {
      throw new Error(
        `${scenario.name} withdrawal events do not match the balance check for ${account}.`,
      );
    }
    expectedWithdrawals.delete(account);
  }
  if (expectedWithdrawals.size > 0) {
    throw new Error(
      `${scenario.name} is missing a balance check for a withdrawn account.`,
    );
  }
}

function validateDojangCheck(
  scenario,
  expectedAcceptanceSnapshotVerification,
) {
  assertObject(
    scenario.dojangCheck,
    `${scenario.name}.dojangCheck`,
  );
  if (!isAddress(scenario.dojangCheck.developerAccount)) {
    throw new Error(`${scenario.name} has an invalid Dojang account.`);
  }
  if (scenario.dojangCheck.expectedCurrentVerification !== false) {
    throw new Error(
      `${scenario.name} must prove the current Dojang verification is false.`,
    );
  }
  if (
    scenario.dojangCheck.expectedAcceptanceSnapshotVerification !==
    expectedAcceptanceSnapshotVerification
  ) {
    throw new Error(
      `${scenario.name} has an invalid acceptance snapshot expectation.`,
    );
  }
}

function validateTransaction(scenarioName, transaction, hashes) {
  assertObject(transaction, `${scenarioName} transaction`);
  if (!isHash(transaction.hash)) {
    throw new Error(`${scenarioName} has an invalid transaction hash.`);
  }
  const hash = transaction.hash.toLowerCase();
  if (hashes.has(hash)) {
    throw new Error(`Transaction hash is reused: ${transaction.hash}`);
  }
  hashes.add(hash);
  if (!TRANSACTION_ACTIONS.has(transaction.expectedAction)) {
    throw new Error(`${scenarioName} has an invalid expectedAction.`);
  }
  if (!["success", "reverted"].includes(transaction.expectedStatus)) {
    throw new Error(`${scenarioName} has an invalid expectedStatus.`);
  }
  if (transaction.expectedStatus === "success") {
    if (
      !Array.isArray(transaction.expectedEvents) ||
      transaction.expectedEvents.length === 0
    ) {
      throw new Error(
        `${scenarioName} successful transactions must declare expectedEvents.`,
      );
    }
    for (const event of transaction.expectedEvents) {
      assertObject(event, `${scenarioName} expected event`);
      if (typeof event.name !== "string" || event.name.length === 0) {
        throw new Error(`${scenarioName} has an invalid expected event name.`);
      }
      if (event.args !== undefined) {
        assertObject(event.args, `${scenarioName} expected event args`);
      }
    }
  } else if (
    transaction.expectedEvents !== undefined &&
    transaction.expectedEvents.length > 0
  ) {
    throw new Error(
      `${scenarioName} reverted transactions cannot declare expectedEvents.`,
    );
  }
}

function assertAccounting(accounting) {
  assertObject(accounting, "expectedAccounting");
  for (const key of [
    "totalDeposited",
    "totalLocked",
    "totalClaimable",
    "totalWithdrawn",
  ]) {
    assertUintString(accounting[key], `expectedAccounting.${key}`);
  }
  if (
    BigInt(accounting.totalLocked) +
      BigInt(accounting.totalClaimable) +
      BigInt(accounting.totalWithdrawn) !==
    BigInt(accounting.totalDeposited)
  ) {
    throw new Error("Expected accounting values do not satisfy the invariant.");
  }
}

function assertUintString(value, label) {
  if (typeof value !== "string" || !UINT_PATTERN.test(value)) {
    throw new Error(`${label} must be an unsigned integer string.`);
  }
}

function assertObject(value, label) {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new Error(`${label} must be an object.`);
  }
}
