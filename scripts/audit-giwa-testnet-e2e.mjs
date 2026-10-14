import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import {
  createPublicClient,
  decodeEventLog,
  getAddress,
  http,
  isAddressEqual,
} from "viem";
import escrowAbi from "../packages/blockchain/abi/GidanMilestoneEscrowV1.json" with {
  type: "json",
};
import { validateGiwaE2eManifest } from "./lib/giwa-e2e-manifest.mjs";

const dojangVerifierAbi = [
  {
    type: "function",
    name: "isVerified",
    stateMutability: "view",
    inputs: [
      { name: "primaryAddress", type: "address" },
      { name: "attesterId", type: "bytes32" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
];

const argumentsList = process.argv.slice(2);
const validateOnly = argumentsList.includes("--validate-only");
const manifestPath =
  argumentsList.find((argument) => !argument.startsWith("--")) ??
  "testnet/giwa-e2e-manifest.json";
const manifest = validateGiwaE2eManifest(
  JSON.parse(await readFile(manifestPath, "utf8")),
);

if (validateOnly) {
  console.log(
    JSON.stringify(
      {
        valid: true,
        manifestPath,
        chainId: manifest.chainId,
        contractAddress: getAddress(manifest.contractAddress),
        sourceCommit: manifest.sourceCommit,
        scenarioCount: manifest.scenarios.length,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const supabaseUrl = requiredEnvironment("NEXT_PUBLIC_SUPABASE_URL");
const supabaseSecret = requiredEnvironment("SUPABASE_SECRET_KEY");
const admin = createClient(supabaseUrl, supabaseSecret, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});
const contractAddress = getAddress(manifest.contractAddress);
const rpcUrl =
  process.env.INDEXER_RPC_URL?.trim() ??
  process.env.NEXT_PUBLIC_GIWA_RPC_URL?.trim() ??
  "https://sepolia-rpc.giwa.io";
const explorerUrl = (
  process.env.NEXT_PUBLIC_GIWA_EXPLORER_URL ??
  "https://sepolia-explorer.giwa.io"
).replace(/\/$/, "");
const client = createPublicClient({ transport: http(rpcUrl) });

if ((await client.getChainId()) !== 91342) {
  throw new Error("Configured RPC is not GIWA Sepolia.");
}
if ((await client.getCode({ address: contractAddress })) === "0x") {
  throw new Error("Manifest escrow address has no runtime code.");
}

const contractRecord = await requireSingle(
  admin
    .from("blockchain_contracts")
    .select("id, source_commit_sha, deployed_block_number")
    .eq("chain_id", 91342)
    .eq("address", contractAddress.toLowerCase())
    .eq("name", "GidanMilestoneEscrowV1")
    .eq("is_active", true)
    .maybeSingle(),
  "approved active escrow deployment",
);
if (
  contractRecord.source_commit_sha?.toLowerCase() !==
  manifest.sourceCommit.toLowerCase()
) {
  throw new Error(
    "Manifest sourceCommit does not match the approved deployment record.",
  );
}
if (contractRecord.deployed_block_number === null) {
  throw new Error("Approved deployment record has no deployed block number.");
}
const [dojangVerifierAddress, dojangAttesterId] = await Promise.all([
  client.readContract({
    address: contractAddress,
    abi: escrowAbi,
    functionName: "dojangVerifier",
  }),
  client.readContract({
    address: contractAddress,
    abi: escrowAbi,
    functionName: "dojangAttesterId",
  }),
]);

const report = [];
for (const scenario of manifest.scenarios) {
  const agreementRecordId =
    scenario.expectedDatabase.agreementRecordId;
  const agreement = await requireSingle(
    admin
      .from("agreements")
      .select(
        "id, state, onchain_agreement_id, contract_id, developer_wallet_id, acceptance_verification_snapshot_id",
      )
      .eq("id", agreementRecordId)
      .maybeSingle(),
    `${scenario.name} agreement`,
  );
  assertEqual(
    agreement.state,
    scenario.expectedDatabase.agreementState,
    `${scenario.name} agreement state`,
  );
  assertEqual(
    agreement.onchain_agreement_id?.toLowerCase(),
    scenario.expectedDatabase.onchainAgreementId.toLowerCase(),
    `${scenario.name} on-chain agreement ID`,
  );
  assertEqual(
    agreement.contract_id,
    contractRecord.id,
    `${scenario.name} contract record`,
  );

  const milestoneRows = await requireMany(
    admin
      .from("agreement_milestones")
      .select("milestone_index, state")
      .eq("agreement_id", agreementRecordId)
      .order("milestone_index"),
    `${scenario.name} milestones`,
  );
  const expectedMilestones = [...scenario.expectedDatabase.milestones]
    .sort((left, right) => left.index - right.index)
    .map(({ index, state }) => ({
      milestone_index: index,
      state,
    }));
  assertJsonEqual(
    milestoneRows,
    expectedMilestones,
    `${scenario.name} milestone database states`,
  );

  const auditedTransactions = [];
  const withdrawnByAccount = new Map();
  let revertedAcceptanceSnapshotId = null;
  for (const item of scenario.transactions) {
    const receipt = await client.getTransactionReceipt({
      hash: item.hash,
    });
    const actualEvents = decodeEscrowEvents(receipt.logs, contractAddress);
    const expectedReceiptStatus =
      item.expectedStatus === "success" ? "success" : "reverted";
    assertEqual(
      receipt.status,
      expectedReceiptStatus,
      `${scenario.name} ${item.hash} receipt status`,
    );

    if (item.expectedStatus === "success") {
      assertExpectedEvents(
        actualEvents,
        item.expectedEvents,
        `${scenario.name} ${item.hash} receipt`,
      );
    } else if (actualEvents.length > 0) {
      throw new Error(
        `${scenario.name} ${item.hash} reverted but emitted escrow events.`,
      );
    }

    for (const event of actualEvents) {
      if (event.eventName !== "FundsWithdrawn") continue;
      const account = getAddress(event.args.account);
      const previous = withdrawnByAccount.get(account) ?? 0n;
      withdrawnByAccount.set(
        account,
        previous + BigInt(event.args.amount),
      );
    }

    const storedTransaction = await requireSingle(
      admin
        .from("chain_transactions")
        .select(
          "id, agreement_id, contract_id, action, status, transaction_hash, block_number, block_hash, verification_snapshot_id",
        )
        .eq("chain_id", 91342)
        .eq("transaction_hash", item.hash.toLowerCase())
        .maybeSingle(),
      `${scenario.name} stored transaction ${item.hash}`,
    );
    assertEqual(
      storedTransaction.agreement_id,
      agreementRecordId,
      `${scenario.name} transaction agreement`,
    );
    assertEqual(
      storedTransaction.contract_id,
      contractRecord.id,
      `${scenario.name} transaction contract`,
    );
    assertEqual(
      storedTransaction.action,
      item.expectedAction,
      `${scenario.name} transaction action`,
    );
    if (item.expectedStatus === "success") {
      if (
        !["confirmed", "safe", "finalized"].includes(
          storedTransaction.status,
        )
      ) {
        throw new Error(
          `${scenario.name} ${item.hash} is not confirmed in chain_transactions.`,
        );
      }
      assertEqual(
        String(storedTransaction.block_number),
        receipt.blockNumber.toString(),
        `${scenario.name} transaction block number`,
      );
      assertEqual(
        storedTransaction.block_hash?.toLowerCase(),
        receipt.blockHash.toLowerCase(),
        `${scenario.name} transaction block hash`,
      );
    } else {
      assertEqual(
        storedTransaction.status,
        "failed",
        `${scenario.name} reverted transaction database status`,
      );
      if (item.expectedAction === "accept_agreement") {
        revertedAcceptanceSnapshotId =
          storedTransaction.verification_snapshot_id;
      }
    }

    const storedEvents = await requireMany(
      admin
        .from("chain_events")
        .select(
          "event_name, decoded_payload, contract_address, block_number, block_hash, finality_status",
        )
        .eq("chain_id", 91342)
        .eq("transaction_hash", item.hash.toLowerCase())
        .order("log_index"),
      `${scenario.name} stored events ${item.hash}`,
    );
    const activeStoredEvents = storedEvents.filter(
      (event) => event.finality_status !== "removed",
    );
    if (item.expectedStatus === "success") {
      for (const event of activeStoredEvents) {
        assertEqual(
          event.contract_address,
          contractAddress.toLowerCase(),
          `${scenario.name} stored event contract`,
        );
      }
      assertExpectedEvents(
        activeStoredEvents.map((event) => ({
          eventName: event.event_name,
          args: event.decoded_payload,
        })),
        item.expectedEvents,
        `${scenario.name} ${item.hash} database events`,
      );
    } else if (activeStoredEvents.length > 0) {
      throw new Error(
        `${scenario.name} reverted transaction has active database events.`,
      );
    }

    auditedTransactions.push({
      hash: item.hash,
      action: item.expectedAction,
      expectedStatus: item.expectedStatus,
      databaseStatus: storedTransaction.status,
      blockNumber: receipt.blockNumber.toString(),
      events: (item.expectedEvents ?? []).map((event) => event.name),
      explorerUrl: `${explorerUrl}/tx/${item.hash}`,
    });
  }

  const balanceReport = [];
  for (const balance of scenario.balanceChecks) {
    const account = getAddress(balance.account);
    const claimable = await client.readContract({
      address: contractAddress,
      abi: escrowAbi,
      functionName: "claimable",
      args: [account],
    });
    assertEqual(
      claimable.toString(),
      balance.expectedClaimableWei,
      `${scenario.name} ${account} claimable balance`,
    );
    assertEqual(
      (withdrawnByAccount.get(account) ?? 0n).toString(),
      balance.expectedWithdrawnWei,
      `${scenario.name} ${account} withdrawn amount`,
    );
    balanceReport.push({
      account,
      claimableWei: claimable.toString(),
      withdrawnWei: (withdrawnByAccount.get(account) ?? 0n).toString(),
    });
  }

  let dojangReport = null;
  if (scenario.dojangCheck) {
    const developerAccount = getAddress(
      scenario.dojangCheck.developerAccount,
    );
    const wallet = await requireSingle(
      admin
        .from("wallets")
        .select("id, address")
        .eq("id", agreement.developer_wallet_id)
        .maybeSingle(),
      `${scenario.name} developer wallet`,
    );
    assertEqual(
      wallet.address,
      developerAccount.toLowerCase(),
      `${scenario.name} Dojang developer wallet`,
    );
    const currentVerification = await client.readContract({
      address: dojangVerifierAddress,
      abi: dojangVerifierAbi,
      functionName: "isVerified",
      args: [developerAccount, dojangAttesterId],
    });
    assertEqual(
      currentVerification,
      scenario.dojangCheck.expectedCurrentVerification,
      `${scenario.name} current Dojang verification`,
    );

    let acceptanceSnapshotVerification = null;
    let intentSnapshotVerification = null;
    if (
      scenario.dojangCheck
        .expectedAcceptanceSnapshotVerification === null
    ) {
      assertEqual(
        agreement.acceptance_verification_snapshot_id,
        null,
        `${scenario.name} acceptance snapshot`,
      );
      const intentSnapshot = await requireSingle(
        admin
          .from("wallet_verification_snapshots")
          .select(
            "wallet_id, verifier_address, attester_id, is_verified, observed_block_number, observed_block_hash",
          )
          .eq("id", revertedAcceptanceSnapshotId)
          .maybeSingle(),
        `${scenario.name} intent verification snapshot`,
      );
      await assertDojangSnapshot({
        snapshot: intentSnapshot,
        walletId: wallet.id,
        account: developerAccount,
        verifierAddress: dojangVerifierAddress,
        attesterId: dojangAttesterId,
        expectedVerification:
          scenario.dojangCheck
            .expectedIntentSnapshotVerification,
        label: `${scenario.name} intent snapshot`,
      });
      intentSnapshotVerification = intentSnapshot.is_verified;
    } else {
      const snapshot = await requireSingle(
        admin
          .from("wallet_verification_snapshots")
          .select(
            "wallet_id, verifier_address, attester_id, is_verified, observed_block_number, observed_block_hash",
          )
          .eq(
            "id",
            agreement.acceptance_verification_snapshot_id,
          )
          .maybeSingle(),
        `${scenario.name} acceptance verification snapshot`,
      );
      await assertDojangSnapshot({
        snapshot,
        walletId: wallet.id,
        account: developerAccount,
        verifierAddress: dojangVerifierAddress,
        attesterId: dojangAttesterId,
        expectedVerification:
          scenario.dojangCheck
            .expectedAcceptanceSnapshotVerification,
        label: `${scenario.name} acceptance snapshot`,
      });
      acceptanceSnapshotVerification = snapshot.is_verified;
    }
    dojangReport = {
      developerAccount,
      currentVerification,
      acceptanceSnapshotVerification,
      intentSnapshotVerification,
    };
  }

  report.push({
    name: scenario.name,
    status: "verified",
    agreementRecordId,
    onchainAgreementId:
      scenario.expectedDatabase.onchainAgreementId,
    agreementState: agreement.state,
    milestones: milestoneRows,
    transactions: auditedTransactions,
    balances: balanceReport,
    dojang: dojangReport,
  });
}

const [totalDeposited, totalLocked, totalClaimable, totalWithdrawn] =
  await Promise.all(
    [
      "totalDeposited",
      "totalLocked",
      "totalClaimable",
      "totalWithdrawn",
    ].map((functionName) =>
      client.readContract({
        address: contractAddress,
        abi: escrowAbi,
        functionName,
      }),
    ),
  );
if (
  totalLocked + totalClaimable + totalWithdrawn !==
  totalDeposited
) {
  throw new Error("Global escrow accounting invariant does not hold.");
}
const accounting = {
  totalDeposited: totalDeposited.toString(),
  totalLocked: totalLocked.toString(),
  totalClaimable: totalClaimable.toString(),
  totalWithdrawn: totalWithdrawn.toString(),
};
assertJsonEqual(
  accounting,
  manifest.expectedAccounting,
  "global escrow accounting",
);

console.log(
  JSON.stringify(
    {
      verified: true,
      chainId: 91342,
      contractAddress,
      sourceCommit: manifest.sourceCommit,
      deployedBlockNumber: String(
        contractRecord.deployed_block_number,
      ),
      dojangVerifierAddress,
      dojangAttesterId,
      scenarios: report,
      accounting,
    },
    null,
    2,
  ),
);

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required for live E2E reconciliation.`);
  }
  return value;
}

async function requireSingle(query, label) {
  const { data, error } = await query;
  if (error) {
    throw new Error(`Cannot read ${label}: ${error.message}`);
  }
  if (!data) {
    throw new Error(`Missing ${label}.`);
  }
  return data;
}

async function requireMany(query, label) {
  const { data, error } = await query;
  if (error) {
    throw new Error(`Cannot read ${label}: ${error.message}`);
  }
  return data ?? [];
}

function decodeEscrowEvents(logs, address) {
  return logs.flatMap((log) => {
    if (!isAddressEqual(log.address, address)) return [];
    try {
      const decoded = decodeEventLog({
        abi: escrowAbi,
        topics: log.topics,
        data: log.data,
        strict: true,
      });
      return [
        {
          eventName: decoded.eventName,
          args: decoded.args ?? {},
        },
      ];
    } catch {
      return [];
    }
  });
}

function assertExpectedEvents(actualEvents, expectedEvents, label) {
  const usedIndexes = new Set();
  for (const expected of expectedEvents) {
    const index = actualEvents.findIndex(
      (actual, candidateIndex) =>
        !usedIndexes.has(candidateIndex) &&
        actual.eventName === expected.name &&
        expectedArgsMatch(actual.args, expected.args ?? {}),
    );
    if (index === -1) {
      throw new Error(`${label} is missing ${expected.name}.`);
    }
    usedIndexes.add(index);
  }
}

function expectedArgsMatch(actual, expected) {
  return Object.entries(expected).every(([key, expectedValue]) => {
    const actualValue = actual[key];
    if (
      typeof actualValue === "string" &&
      typeof expectedValue === "string" &&
      actualValue.startsWith("0x") &&
      expectedValue.startsWith("0x")
    ) {
      return actualValue.toLowerCase() === expectedValue.toLowerCase();
    }
    return String(actualValue) === String(expectedValue);
  });
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(
      `${label} mismatch: expected ${String(expected)}, received ${String(actual)}.`,
    );
  }
}

function assertJsonEqual(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${label} mismatch: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`,
    );
  }
}

async function assertDojangSnapshot({
  snapshot,
  walletId,
  account,
  verifierAddress,
  attesterId,
  expectedVerification,
  label,
}) {
  assertEqual(snapshot.wallet_id, walletId, `${label} wallet`);
  assertEqual(
    snapshot.verifier_address,
    verifierAddress.toLowerCase(),
    `${label} verifier`,
  );
  assertEqual(
    snapshot.attester_id,
    attesterId.toLowerCase(),
    `${label} attester`,
  );
  assertEqual(
    snapshot.is_verified,
    expectedVerification,
    `${label} verification`,
  );
  const observedBlockNumber = BigInt(snapshot.observed_block_number);
  const observedBlock = await client.getBlock({
    blockNumber: observedBlockNumber,
  });
  assertEqual(
    snapshot.observed_block_hash,
    observedBlock.hash.toLowerCase(),
    `${label} observed block hash`,
  );
  const historicalVerification = await client.readContract({
    address: verifierAddress,
    abi: dojangVerifierAbi,
    functionName: "isVerified",
    args: [account, attesterId],
    blockNumber: observedBlockNumber,
  });
  assertEqual(
    historicalVerification,
    expectedVerification,
    `${label} historical verification`,
  );
}
