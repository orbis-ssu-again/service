import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  getGiwaRuntimeConfig,
  type GiwaRuntimeConfig,
} from "./config";
import { gidanEscrowAbi } from "./escrow";
import {
  chainEventKey,
  decodeApprovedEscrowLog,
  deriveAgreementProjection,
  type IndexedEscrowEvent,
} from "./indexer";
import {
  matchSafeDisputeResolutions,
  type PendingSafeResolution,
} from "./safe-execution";
import { DEFAULT_GEMINI_QUALITATIVE_MODEL } from "../evaluation/gemini-qualitative-evaluator";
import { GEMINI_QUALITATIVE_PROMPT_VERSION } from "../evaluation/qualitative-evaluation";

const AGREEMENT_STATES = [
  "none",
  "funded_unassigned",
  "assigned",
  "active",
  "completed",
  "refundable",
  "refunded",
] as const;

const MILESTONE_STATES = [
  "pending",
  "submitted",
  "revision_requested",
  "claimable",
  "disputed",
  "resolved",
] as const;

type IndexerOptions = {
  admin: SupabaseClient;
  client: PublicClient;
  config?: GiwaRuntimeConfig;
  batchSize?: bigint;
  reorgOverlap?: bigint;
};

type ContractRow = {
  id: string;
  deployed_block_number: number | string | null;
};

type CursorRow = {
  id: string;
  next_block_number: number | string;
};

type StoredEventRow = {
  id: string;
  transaction_hash: Hex;
  log_index: number;
  block_hash: Hex;
  finality_status: "confirmed" | "safe" | "finalized" | "removed";
  decoded_payload: Record<string, unknown>;
};

export async function runGiwaIndexer(options: IndexerOptions) {
  const config = options.config ?? getGiwaRuntimeConfig();
  if (!config.escrowAddress) {
    throw new Error("GIDAN escrow address is not configured.");
  }

  const contractAddress = getAddress(config.escrowAddress);
  const { data: contractData, error: contractError } =
    await options.admin
      .from("blockchain_contracts")
      .select("id, deployed_block_number")
      .eq("chain_id", config.chainId)
      .eq("address", contractAddress.toLowerCase())
      .eq("name", "GidanMilestoneEscrowV1")
      .eq("is_active", true)
      .maybeSingle();

  if (contractError || !contractData) {
    throw new Error(
      "Approved active GidanMilestoneEscrowV1 deployment is missing.",
    );
  }

  const contract = contractData as ContractRow;
  if (contract.deployed_block_number === null) {
    throw new Error("Escrow deployment block is not recorded.");
  }

  const deployedBlock = BigInt(contract.deployed_block_number);
  const { data: cursorData } = await options.admin
    .from("chain_sync_cursors")
    .select("id, next_block_number")
    .eq("contract_id", contract.id)
    .maybeSingle();
  const cursor = cursorData as CursorRow | null;
  const nextBlock = cursor
    ? BigInt(cursor.next_block_number)
    : deployedBlock;
  const overlap = options.reorgOverlap ?? 20n;
  const fromBlock =
    nextBlock > deployedBlock + overlap
      ? nextBlock - overlap
      : deployedBlock;
  const headBlock = await options.client.getBlockNumber();

  if (fromBlock > headBlock) {
    await updateFinality(
      options.admin,
      options.client,
      config,
      contractAddress,
    );
    return {
      fromBlock: fromBlock.toString(),
      toBlock: headBlock.toString(),
      inserted: 0,
      updated: 0,
      removed: 0,
      caughtUp: true,
    };
  }

  const batchSize = options.batchSize ?? 500n;
  const toBlock = minBigInt(fromBlock + batchSize - 1n, headBlock);
  await options.admin.from("chain_sync_cursors").upsert(
    {
      contract_id: contract.id,
      chain_id: config.chainId,
      next_block_number: nextBlock.toString(),
      status: "syncing",
      failure_reason: null,
    },
    { onConflict: "contract_id" },
  );

  try {
    const rawLogs = await options.client.getLogs({
      address: contractAddress,
      fromBlock,
      toBlock,
    });
    const events = rawLogs
      .map((log) => decodeApprovedEscrowLog(log, contractAddress))
      .filter((event): event is IndexedEscrowEvent => event !== null);

    const { data: storedData, error: storedError } = await options.admin
      .from("chain_events")
      .select(
        "id, transaction_hash, log_index, block_hash, finality_status, decoded_payload",
      )
      .eq("chain_id", config.chainId)
      .eq("contract_address", contractAddress.toLowerCase())
      .gte("block_number", fromBlock.toString())
      .lte("block_number", toBlock.toString());

    if (storedError) {
      throw new Error(`Cannot read stored chain events: ${storedError.message}`);
    }

    const storedEvents = (storedData ?? []) as StoredEventRow[];
    const storedByKey = new Map(
      storedEvents.map((event) => [
        `${event.transaction_hash.toLowerCase()}:${event.log_index}`,
        event,
      ]),
    );
    const remoteKeys = new Set(events.map(chainEventKey));
    const affectedAgreementIds = new Set<Hex>();
    let inserted = 0;
    let updated = 0;
    let removed = 0;

    for (const stored of storedEvents) {
      const key = `${stored.transaction_hash.toLowerCase()}:${stored.log_index}`;
      if (
        !remoteKeys.has(key) &&
        stored.finality_status !== "removed"
      ) {
        const { error } = await options.admin
          .from("chain_events")
          .update({
            finality_status: "removed",
            removed_at: new Date().toISOString(),
          })
          .eq("id", stored.id);
        if (error) {
          throw new Error(`Cannot mark removed event: ${error.message}`);
        }

        const agreementId = jsonAgreementId(stored.decoded_payload);
        if (agreementId) {
          affectedAgreementIds.add(agreementId);
        }
        removed += 1;
      }
    }

    // Bind Safe-executed intents before the hash lookup below, so the
    // chain_events row links to the transaction it belongs to.
    await bindSafeExecutedIntents(options.admin, events, config.chainId);

    const transactionIds = await loadTransactionIds(
      options.admin,
      events.map((event) => event.transactionHash),
    );

    for (const event of events) {
      const key = chainEventKey(event);
      const stored = storedByKey.get(key);
      const eventRow = {
        chain_transaction_id:
          transactionIds.get(event.transactionHash.toLowerCase()) ?? null,
        chain_id: config.chainId,
        transaction_hash: event.transactionHash.toLowerCase(),
        contract_address: contractAddress.toLowerCase(),
        event_name: event.eventName,
        log_index: event.logIndex,
        block_number: event.blockNumber.toString(),
        block_hash: event.blockHash.toLowerCase(),
        decoded_payload: event.args,
        finality_status: "confirmed",
        removed_at: null,
        observed_at: new Date().toISOString(),
      };

      if (
        stored &&
        stored.block_hash.toLowerCase() ===
          event.blockHash.toLowerCase() &&
        stored.finality_status !== "removed"
      ) {
        // Re-apply the idempotent projection so a previous process
        // interruption between event persistence and projection is repaired.
        await applyEventProjection(options.admin, event, config.chainId);
        continue;
      }

      const query = stored
        ? options.admin
            .from("chain_events")
            .update(eventRow)
            .eq("id", stored.id)
        : options.admin.from("chain_events").insert(eventRow);
      const { error } = await query;
      if (error) {
        throw new Error(`Cannot persist chain event: ${error.message}`);
      }

      await applyEventProjection(options.admin, event, config.chainId);
      if (stored) {
        updated += 1;
      } else {
        inserted += 1;
      }
    }

    for (const agreementId of affectedAgreementIds) {
      await reconcileAgreementFromChain(
        options.admin,
        options.client,
        contractAddress,
        agreementId,
      );
    }

    const canonicalNextBlock = maxBigInt(nextBlock, toBlock + 1n);
    const observedBlock = await options.client.getBlock({
      blockNumber: toBlock,
    });
    await options.admin.from("chain_sync_cursors").upsert(
      {
        contract_id: contract.id,
        chain_id: config.chainId,
        next_block_number: canonicalNextBlock.toString(),
        last_observed_block_hash: observedBlock.hash.toLowerCase(),
        status: "idle",
        failure_reason: null,
      },
      { onConflict: "contract_id" },
    );

    await updateFinality(
      options.admin,
      options.client,
      config,
      contractAddress,
      contract.id,
    );

    return {
      fromBlock: fromBlock.toString(),
      toBlock: toBlock.toString(),
      inserted,
      updated,
      removed,
      caughtUp: toBlock >= headBlock,
    };
  } catch (error) {
    await options.admin.from("chain_sync_cursors").upsert(
      {
        contract_id: contract.id,
        chain_id: config.chainId,
        next_block_number: nextBlock.toString(),
        status: "failed",
        failure_reason:
          error instanceof Error ? error.message.slice(0, 1000) : "Unknown",
      },
      { onConflict: "contract_id" },
    );
    throw error;
  }
}

/**
 * Attaches a confirmed Safe execution to the intent that asked for it.
 *
 * resolve_dispute is executed by the GIDAN Safe, not by a browser wallet, so
 * nothing in the product ever learns the transaction hash: the administrator
 * signs in the Safe UI, possibly hours later and possibly alongside other
 * owners. Without this the intent stays 'wallet_confirming' forever, the
 * DisputeResolved projection below never finds a transaction row, and the
 * dispute never becomes resolved.
 *
 * The match is on resolutionHash, which the escrow emits and which
 * app/api/admin/disputes/[disputeId]/resolution/route.ts stored in
 * expected_event_args. It is a hash over a canonical document containing a
 * fresh UUID nonce, so it identifies exactly one intent and cannot collide with
 * another dispute or another attempt at the same one.
 *
 * This does not weaken verification. resolveDispute is onlyRole(ARBITER_ROLE)
 * and the Safe holds that role, so only a Safe execution can produce this event
 * at all, and the event was decoded from a log emitted by the approved escrow
 * address. Both facts are established before we get here.
 */
async function bindSafeExecutedIntents(
  admin: SupabaseClient,
  events: IndexedEscrowEvent[],
  chainId: number,
) {
  if (!events.some((event) => event.eventName === "DisputeResolved")) {
    return;
  }

  const { data: pending } = await admin
    .from("chain_transactions")
    .select("id, expected_event_args")
    .eq("chain_id", chainId)
    .eq("action", "resolve_dispute")
    .eq("execution_mode", "safe")
    .eq("source_record_type", "dispute")
    .is("transaction_hash", null)
    .in("status", ["wallet_confirming", "submitted", "preconfirmed"]);

  const bindings = matchSafeDisputeResolutions(
    events,
    (pending ?? []) as PendingSafeResolution[],
  );
  const now = new Date().toISOString();
  for (const binding of bindings) {
    const { error } = await admin
      .from("chain_transactions")
      .update({
        transaction_hash: binding.transactionHash,
        block_number: binding.blockNumber,
        block_hash: binding.blockHash,
        status: "confirmed",
        submitted_at: now,
        confirmed_at: now,
        failure_reason: null,
      })
      .eq("id", binding.id)
      // Re-checked in the UPDATE so a concurrent /submitted for the same intent
      // is never overwritten.
      .is("transaction_hash", null);
    if (error) {
      throw new Error(
        `Cannot bind the Safe dispute resolution: ${error.message}`,
      );
    }
  }
}

async function loadTransactionIds(
  admin: SupabaseClient,
  hashes: Hex[],
) {
  const uniqueHashes = [
    ...new Set(hashes.map((hash) => hash.toLowerCase())),
  ];
  if (uniqueHashes.length === 0) {
    return new Map<string, string>();
  }

  const { data } = await admin
    .from("chain_transactions")
    .select("id, transaction_hash")
    .in("transaction_hash", uniqueHashes);

  return new Map(
    (data ?? []).flatMap((row) =>
      row.transaction_hash
        ? [[row.transaction_hash.toLowerCase(), row.id] as const]
        : [],
    ),
  );
}

export async function applyEventProjection(
  admin: SupabaseClient,
  event: IndexedEscrowEvent,
  // The chain this event was observed on. Previously four intent lookups below
  // hardcoded 91342, so on any other configured chain they matched nothing and
  // the projection silently became a no-op.
  chainId: number,
) {
  const projection = deriveAgreementProjection(event);
  if (!projection) {
    return;
  }

  if (projection.agreementState || projection.lifecycleTimestamp) {
    const agreementUpdate: Record<string, string> = {};
    if (projection.agreementState) {
      agreementUpdate.state = projection.agreementState;
    }
    if (projection.lifecycleTimestamp) {
      const timestamp = projection.lifecycleTimestamp;
      const { data: existingAgreement, error: readError } = await admin
        .from("agreements")
        .select(timestamp)
        .eq("onchain_agreement_id", projection.agreementId)
        .maybeSingle();
      if (readError) {
        throw new Error(
          `Cannot read agreement timestamp: ${readError.message}`,
        );
      }
      const existingTimestamp = (
        existingAgreement as Record<string, unknown> | null
      )?.[timestamp];
      agreementUpdate[timestamp] =
        typeof existingTimestamp === "string"
          ? existingTimestamp
          : new Date().toISOString();
    }
    const { error } = await admin
      .from("agreements")
      .update(agreementUpdate)
      .eq("onchain_agreement_id", projection.agreementId);
    if (error) {
      throw new Error(`Cannot project agreement state: ${error.message}`);
    }
  }

  if (
    [
      "EscrowCreated",
      "AgreementAccepted",
      "AgreementCompleted",
      "EscrowRefunded",
    ].includes(event.eventName)
  ) {
    const { data: sourceAgreement } = await admin
      .from("agreements")
      .select(
        "id, source_type, private_offer_id, challenge_quest_id",
      )
      .eq("onchain_agreement_id", projection.agreementId)
      .maybeSingle();
    if (sourceAgreement?.source_type === "direct_offer") {
      const sourceState =
        event.eventName === "EscrowCreated"
          ? "sent"
          : event.eventName === "AgreementAccepted"
            ? "in_progress"
            : event.eventName === "AgreementCompleted"
              ? "completed"
              : "cancelled";
      await admin
        .from("private_offers")
        .update({ status: sourceState })
        .eq("id", sourceAgreement.private_offer_id);
    } else if (sourceAgreement?.challenge_quest_id) {
      const sourceState =
        event.eventName === "AgreementCompleted"
          ? "completed"
          : event.eventName === "EscrowRefunded"
            ? "cancelled"
            : "in_progress";
      const { data: quest } = await admin
        .from("challenge_quests")
        .update({ status: sourceState })
        .eq("id", sourceAgreement.challenge_quest_id)
        .select("challenge_id")
        .maybeSingle();
      if (quest) {
        await admin
          .from("challenges")
          .update({ status: sourceState })
          .eq("id", quest.challenge_id);
      }
    }
  }

  if (event.eventName === "DeveloperAssigned") {
    const { data: assignmentTransaction } = await admin
      .from("chain_transactions")
      .select("source_record_id, assignment_payload")
      .eq("chain_id", chainId)
      .eq("transaction_hash", event.transactionHash.toLowerCase())
      .eq("action", "assign_developer")
      .eq("source_record_type", "quest_application")
      .maybeSingle();
    const { data: agreement } = await admin
      .from("agreements")
      .select("id, selected_application_id, challenge_quest_id")
      .eq("onchain_agreement_id", projection.agreementId)
      .maybeSingle();
    const selectedApplicationId =
      assignmentTransaction?.source_record_id ??
      agreement?.selected_application_id;
    if (agreement && selectedApplicationId) {
      const { data: application } = await admin
        .from("quest_applications")
        .select(
          "id, challenge_quest_id, developer_id, developer_wallet_id, eligibility_snapshot_id",
        )
        .eq("id", selectedApplicationId)
        .eq("challenge_quest_id", agreement.challenge_quest_id)
        .maybeSingle();
      const { data: developerWallet } = application
        ? await admin
            .from("wallets")
            .select("address")
            .eq("id", application.developer_wallet_id)
            .maybeSingle()
        : { data: null };
      const assignedDeveloper = event.args.developer;
      if (
        !application ||
        typeof assignedDeveloper !== "string" ||
        developerWallet?.address.toLowerCase() !==
          assignedDeveloper.toLowerCase()
      ) {
        throw new Error(
          "DeveloperAssigned event does not match its bound application.",
        );
      }

      const selectedAt = new Date().toISOString();
      const agreementTermsHash = event.args.agreementTermsHash;
      const acceptanceDeadline = event.args.acceptanceDeadline;
      const assignmentPayload = assignmentTransaction?.assignment_payload as {
        agreementNonce?: string;
        canonicalAgreement?: Record<string, unknown>;
        canonicalAgreementJson?: string;
        agreementTermsHash?: string;
        acceptanceDeadlineAt?: string;
        eligibilitySnapshotId?: string;
      } | null;
      if (
        !assignmentPayload?.agreementNonce ||
        !assignmentPayload.canonicalAgreement ||
        !assignmentPayload.canonicalAgreementJson ||
        typeof agreementTermsHash !== "string" ||
        assignmentPayload.agreementTermsHash?.toLowerCase() !==
          agreementTermsHash.toLowerCase() ||
        assignmentPayload.eligibilitySnapshotId !==
          application.eligibility_snapshot_id
      ) {
        throw new Error(
          "DeveloperAssigned event is missing its canonical selection payload.",
        );
      }
      const { error: agreementError } = await admin
        .from("agreements")
        .update({
          selected_application_id: application.id,
          developer_id: application.developer_id,
          developer_wallet_id: application.developer_wallet_id,
          eligibility_snapshot_id: application.eligibility_snapshot_id,
          agreement_nonce: assignmentPayload.agreementNonce,
          canonical_agreement: assignmentPayload.canonicalAgreement,
          canonical_agreement_json:
            assignmentPayload.canonicalAgreementJson,
          agreement_terms_hash: agreementTermsHash.toLowerCase(),
          ...(typeof acceptanceDeadline === "string" &&
          /^\d+$/.test(acceptanceDeadline)
            ? {
                acceptance_deadline_at: new Date(
                  Number(acceptanceDeadline) * 1000,
                ).toISOString(),
              }
            : {}),
        })
        .eq("id", agreement.id);
      if (agreementError) {
        throw new Error(
          `Cannot project assigned developer: ${agreementError.message}`,
        );
      }
      const { error: selectedError } = await admin
        .from("quest_applications")
        .update({
          status: "selected",
          selected_at: selectedAt,
        })
        .eq("id", application.id);
      if (selectedError) {
        throw new Error(
          `Cannot project selected application: ${selectedError.message}`,
        );
      }
      const { error: rejectedError } = await admin
        .from("quest_applications")
        .update({ status: "rejected" })
        .eq("challenge_quest_id", agreement.challenge_quest_id)
        .neq("id", application.id)
        .in("status", ["submitted", "shortlisted"]);
      if (rejectedError) {
        throw new Error(
          `Cannot project rejected applications: ${rejectedError.message}`,
        );
      }
    }
  }

  if (event.eventName === "AgreementAccepted") {
    const { data: transaction } = await admin
      .from("chain_transactions")
      .select("verification_snapshot_id")
      .eq("chain_id", chainId)
      .eq("transaction_hash", event.transactionHash.toLowerCase())
      .eq("action", "accept_agreement")
      .maybeSingle();
    if (transaction?.verification_snapshot_id) {
      const { error } = await admin
        .from("agreements")
        .update({
          acceptance_verification_snapshot_id:
            transaction.verification_snapshot_id,
        })
        .eq("onchain_agreement_id", projection.agreementId);
      if (error) {
        throw new Error(
          `Cannot bind accepted Dojang snapshot: ${error.message}`,
        );
      }
    }
  }

  if (
    event.eventName === "AssignmentRejected" ||
    event.eventName === "AssignmentExpired"
  ) {
    const { data: agreement } = await admin
      .from("agreements")
      .select("id, selected_application_id")
      .eq("onchain_agreement_id", projection.agreementId)
      .maybeSingle();
    if (agreement?.selected_application_id) {
      await admin
        .from("quest_applications")
        .update({ status: "rejected" })
        .eq("id", agreement.selected_application_id);
    }
    const { error } = await admin
      .from("agreements")
      .update({
        selected_application_id: null,
        developer_id: null,
        developer_wallet_id: null,
        agreement_nonce: null,
        canonical_agreement: null,
        canonical_agreement_json: null,
        agreement_terms_hash: null,
        eligibility_snapshot_id: null,
        acceptance_verification_snapshot_id: null,
        acceptance_deadline_at: null,
      })
      .eq("onchain_agreement_id", projection.agreementId);
    if (error) {
      throw new Error(
        `Cannot clear expired agreement assignment: ${error.message}`,
      );
    }
  }

  if (
    event.eventName === "DisputeOpened" ||
    event.eventName === "DisputeResolved"
  ) {
    const { data: transaction } = await admin
      .from("chain_transactions")
      .select("id, source_record_id")
      .eq("chain_id", chainId)
      .eq("transaction_hash", event.transactionHash.toLowerCase())
      .eq("source_record_type", "dispute")
      .maybeSingle();
    if (transaction?.source_record_id) {
      if (event.eventName === "DisputeOpened") {
        await admin
          .from("disputes")
          .update({
            opened_chain_transaction_id: transaction.id,
            intent_status: "confirmed",
          })
          .eq("id", transaction.source_record_id);
        await admin.from("case_actions").upsert(
          {
            dispute_id: transaction.source_record_id,
            action_type: "opened",
            chain_transaction_id: transaction.id,
            payload: {
              chainTransactionId: transaction.id,
              transactionHash: event.transactionHash,
            },
          },
          {
            onConflict:
              "dispute_id,action_type,chain_transaction_id",
          },
        );
      } else {
        const developerAmount = jsonAtomic(event.args.developerAmount);
        const sponsorRefund = jsonAtomic(event.args.sponsorRefund);
        const resolutionHash =
          typeof event.args.resolutionHash === "string"
            ? event.args.resolutionHash
            : null;
        const { error } = await admin
          .from("disputes")
          .update({
            status: "resolved",
            resolution_document_hash: resolutionHash,
            developer_amount_atomic: developerAmount,
            sponsor_refund_atomic: sponsorRefund,
            resolved_chain_transaction_id: transaction.id,
            resolved_at: new Date().toISOString(),
          })
          .eq("id", transaction.source_record_id);
        if (error) {
          throw new Error(
            `Cannot project dispute resolution: ${error.message}`,
          );
        }
        await admin.from("case_actions").upsert(
          {
            dispute_id: transaction.source_record_id,
            action_type: "resolved",
            chain_transaction_id: transaction.id,
            payload: {
              chainTransactionId: transaction.id,
              transactionHash: event.transactionHash,
            },
          },
          {
            onConflict:
              "dispute_id,action_type,chain_transaction_id",
          },
        );
      }
    }
  }

  if (
    event.eventName === "MilestoneSubmitted" ||
    event.eventName === "RevisionRequested"
  ) {
    const sourceType =
      event.eventName === "MilestoneSubmitted"
        ? "milestone_submission"
        : "revision_request";
    const { data: transaction } = await admin
      .from("chain_transactions")
      .select("id, source_record_id")
      .eq("chain_id", chainId)
      .eq("transaction_hash", event.transactionHash.toLowerCase())
      .eq("source_record_type", sourceType)
      .maybeSingle();
    if (transaction?.source_record_id) {
      const table =
        sourceType === "milestone_submission"
          ? "milestone_submissions"
          : "revision_requests";
      await admin
        .from(table)
        .update({
          chain_transaction_id: transaction.id,
          intent_status: "confirmed",
        })
        .eq("id", transaction.source_record_id);
      if (sourceType === "milestone_submission") {
        await queueConfirmedMilestoneEvaluation(
          admin,
          transaction.source_record_id,
        );
      }
    }
  }

  if (
    projection.milestoneIndex === undefined ||
    !projection.milestoneState
  ) {
    return;
  }

  const { data: agreement } = await admin
    .from("agreements")
    .select("id")
    .eq("onchain_agreement_id", projection.agreementId)
    .maybeSingle();
  if (!agreement) {
    return;
  }

  const milestoneUpdate: Record<string, string | number> = {
    state: projection.milestoneState,
  };
  if (projection.submissionCount !== undefined) {
    milestoneUpdate.submission_count = projection.submissionCount;
  }

  const { error } = await admin
    .from("agreement_milestones")
    .update(milestoneUpdate)
    .eq("agreement_id", agreement.id)
    .eq("milestone_index", projection.milestoneIndex);
  if (error) {
    throw new Error(`Cannot project milestone state: ${error.message}`);
  }
}

async function queueConfirmedMilestoneEvaluation(
  admin: SupabaseClient,
  milestoneSubmissionId: string,
) {
  const { data: milestoneSubmission, error: submissionError } =
    await admin
      .from("milestone_submissions")
      .select(
        "id, developer_id, github_repository_id, commit_sha, evaluation_requested",
      )
      .eq("id", milestoneSubmissionId)
      .maybeSingle();
  if (submissionError) {
    throw new Error(
      `Cannot load milestone evaluation request: ${submissionError.message}`,
    );
  }
  if (
    !milestoneSubmission?.evaluation_requested ||
    !milestoneSubmission.github_repository_id
  ) {
    return;
  }

  const { data: projectSubmission, error: projectSubmissionError } =
    await admin
      .from("project_submissions")
      .upsert(
        {
          developer_id: milestoneSubmission.developer_id,
          github_repository_id:
            milestoneSubmission.github_repository_id,
          commit_sha: milestoneSubmission.commit_sha,
          milestone_submission_id: milestoneSubmission.id,
          private_offer_milestone_id: null,
          status: "queued",
        },
        { onConflict: "milestone_submission_id" },
      )
      .select("id")
      .single();
  if (projectSubmissionError || !projectSubmission) {
    throw new Error(
      `Cannot create milestone evaluation submission: ${
        projectSubmissionError?.message ?? "missing row"
      }`,
    );
  }

  const { error: evaluationJobError } = await admin
    .from("evaluation_jobs")
    .upsert(
      {
        submission_id: projectSubmission.id,
        attempt: 1,
        provider: "gemini",
        model: DEFAULT_GEMINI_QUALITATIVE_MODEL,
        prompt_version: GEMINI_QUALITATIVE_PROMPT_VERSION,
        status: "queued",
      },
      { onConflict: "submission_id,attempt", ignoreDuplicates: true },
    );
  if (evaluationJobError) {
    throw new Error(
      `Cannot queue milestone evaluation: ${evaluationJobError.message}`,
    );
  }
}

function jsonAtomic(value: unknown) {
  if (
    typeof value === "string" &&
    /^(0|[1-9][0-9]*)$/.test(value)
  ) {
    return value;
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  throw new Error("Decoded dispute amount is invalid.");
}

async function reconcileAgreementFromChain(
  admin: SupabaseClient,
  client: PublicClient,
  contractAddress: Address,
  agreementId: Hex,
) {
  const agreement = (await client.readContract({
    address: contractAddress,
    abi: gidanEscrowAbi,
    functionName: "getAgreement",
    args: [agreementId],
  })) as unknown as {
    developer: Address;
    currentMilestone: number;
    milestoneCount: number;
    state: number;
  };
  const state = AGREEMENT_STATES[agreement.state];
  if (!state || state === "none") {
    return;
  }

  const { data: storedAgreement, error } = await admin
    .from("agreements")
    .update({ state })
    .eq("onchain_agreement_id", agreementId)
    .select(
      "id, source_type, private_offer_id, challenge_quest_id, selected_application_id",
    )
    .maybeSingle();
  if (error || !storedAgreement) {
    return;
  }

  const hasAssignedDeveloper =
    agreement.developer.toLowerCase() !==
    "0x0000000000000000000000000000000000000000";
  if (!hasAssignedDeveloper && storedAgreement.selected_application_id) {
    await admin
      .from("quest_applications")
      .update({ status: "rejected" })
      .eq("id", storedAgreement.selected_application_id);
    await admin
      .from("agreements")
      .update({
        selected_application_id: null,
        developer_id: null,
        developer_wallet_id: null,
        agreement_nonce: null,
        canonical_agreement: null,
        canonical_agreement_json: null,
        agreement_terms_hash: null,
        eligibility_snapshot_id: null,
        acceptance_verification_snapshot_id: null,
        acceptance_deadline_at: null,
      })
      .eq("id", storedAgreement.id);
  }
  await reconcileSourceState(admin, storedAgreement, state);

  for (let index = 0; index < agreement.milestoneCount; index += 1) {
    const milestone = (await client.readContract({
      address: contractAddress,
      abi: gidanEscrowAbi,
      functionName: "getMilestone",
      args: [agreementId, index],
    })) as unknown as {
      state: number;
      submissionCount: number;
    };
    const milestoneState = MILESTONE_STATES[milestone.state];
    if (!milestoneState) {
      continue;
    }

    await admin
      .from("agreement_milestones")
      .update({
        state: milestoneState,
        submission_count: milestone.submissionCount,
      })
      .eq("agreement_id", storedAgreement.id)
      .eq("milestone_index", index);
    if (milestoneState === "disputed") {
      const { data: milestoneRow } = await admin
        .from("agreement_milestones")
        .select("id")
        .eq("agreement_id", storedAgreement.id)
        .eq("milestone_index", index)
        .maybeSingle();
      if (milestoneRow) {
        await admin
          .from("disputes")
          .update({
            status: "under_review",
            resolved_chain_transaction_id: null,
            resolved_at: null,
          })
          .eq("agreement_milestone_id", milestoneRow.id)
          .eq("status", "resolved");
      }
    }
  }
}

async function reconcileSourceState(
  admin: SupabaseClient,
  agreement: {
    source_type: string;
    private_offer_id: string | null;
    challenge_quest_id: string | null;
  },
  state: (typeof AGREEMENT_STATES)[number],
) {
  const sourceState =
    state === "completed"
      ? "completed"
      : state === "refunded"
        ? "cancelled"
        : state === "assigned"
          ? "sent"
          : state === "active"
            ? "in_progress"
            : state === "funded_unassigned"
              ? "funding"
              : "cancelled";
  if (agreement.source_type === "direct_offer" && agreement.private_offer_id) {
    await admin
      .from("private_offers")
      .update({ status: sourceState })
      .eq("id", agreement.private_offer_id);
    return;
  }
  if (!agreement.challenge_quest_id) return;
  const questState =
    state === "completed"
      ? "completed"
      : state === "refunded"
        ? "cancelled"
        : "in_progress";
  const { data: quest } = await admin
    .from("challenge_quests")
    .update({ status: questState })
    .eq("id", agreement.challenge_quest_id)
    .select("challenge_id")
    .maybeSingle();
  if (quest) {
    await admin
      .from("challenges")
      .update({ status: questState })
      .eq("id", quest.challenge_id);
  }
}

async function updateFinality(
  admin: SupabaseClient,
  client: PublicClient,
  config: GiwaRuntimeConfig,
  contractAddress: Address,
  contractId?: string,
) {
  const [safeBlock, finalizedBlock] = await Promise.all([
    client.getBlock({ blockTag: "safe" }).catch(() => null),
    client.getBlock({ blockTag: "finalized" }).catch(() => null),
  ]);

  if (safeBlock) {
    await admin
      .from("chain_events")
      .update({ finality_status: "safe" })
      .eq("chain_id", config.chainId)
      .eq("contract_address", contractAddress.toLowerCase())
      .neq("finality_status", "removed")
      .lte("block_number", safeBlock.number.toString());
  }

  if (finalizedBlock) {
    await admin
      .from("chain_events")
      .update({ finality_status: "finalized" })
      .eq("chain_id", config.chainId)
      .eq("contract_address", contractAddress.toLowerCase())
      .neq("finality_status", "removed")
      .lte("block_number", finalizedBlock.number.toString());
  }

  if (contractId) {
    await admin
      .from("chain_sync_cursors")
      .update({
        last_safe_block_number: safeBlock?.number.toString() ?? null,
        last_finalized_block_number:
          finalizedBlock?.number.toString() ?? null,
      })
      .eq("contract_id", contractId);
  }
}

function jsonAgreementId(payload: Record<string, unknown>) {
  const value = payload.agreementId;
  return typeof value === "string" &&
    /^0x[0-9a-fA-F]{64}$/.test(value)
    ? (value.toLowerCase() as Hex)
    : null;
}

function minBigInt(left: bigint, right: bigint) {
  return left < right ? left : right;
}

function maxBigInt(left: bigint, right: bigint) {
  return left > right ? left : right;
}
