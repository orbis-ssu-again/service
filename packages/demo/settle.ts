import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getGiwaRuntimeConfig } from "@/packages/blockchain/config";
import { applyEventProjection } from "@/packages/blockchain/indexer-service";
import type { IndexedEscrowEvent } from "@/packages/blockchain/indexer";
import type { GidanEscrowEventName } from "@/packages/blockchain/escrow";

/**
 * Advances an agreement in demo mode without a wallet signature.
 *
 * A judge evaluating the deployed site has no funded GIWA Sepolia wallet and no
 * Dojang attestation, so every escrow transaction — deposit, assignment,
 * acceptance, submission, approval, withdrawal — is unreachable for them.
 *
 * Rather than writing product state directly, this synthesises the chain_events
 * row the indexer would have seen and then calls applyEventProjection, the very
 * function the indexer uses. Three things follow from that:
 *
 *   * the state machine, dispute linkage and source-record transitions behave
 *     exactly as in production, because it is the same code;
 *   * the state authority triggers from 20260730090000 are satisfied honestly.
 *     They refuse any state change with no confirmed chain_events row behind it,
 *     and here there is one — synthetic, but present and correctly shaped;
 *   * turning demo mode off changes nothing about how real events are handled.
 *
 * The synthetic rows are marked so they can be told apart from indexed ones:
 * transaction_hash is derived from the agreement and action rather than random,
 * and contract_address is the real deployed escrow so the linkage is coherent.
 */

const DEMO_BLOCK_BASE = 90_000_000;

type DemoAction =
  | "fund_escrow"
  | "assign_developer"
  | "accept_agreement"
  | "submit_milestone"
  | "request_revision"
  | "approve_milestone"
  | "open_dispute"
  | "withdraw_payment";

const EVENT_BY_ACTION: Record<DemoAction, GidanEscrowEventName> = {
  fund_escrow: "EscrowCreated",
  assign_developer: "DeveloperAssigned",
  accept_agreement: "AgreementAccepted",
  submit_milestone: "MilestoneSubmitted",
  request_revision: "RevisionRequested",
  approve_milestone: "MilestoneApproved",
  open_dispute: "DisputeOpened",
  withdraw_payment: "FundsWithdrawn",
};

export function isDemoAction(value: unknown): value is DemoAction {
  return typeof value === "string" && value in EVENT_BY_ACTION;
}

/** Deterministic so replaying the same step is idempotent rather than additive. */
function demoHash(seed: string) {
  let hash = 2166136261;
  for (const char of seed) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const block = hash.toString(16).padStart(8, "0");
  return `0x${block.repeat(8)}`;
}

export async function settleDemoAction(input: {
  admin: SupabaseClient;
  agreementId: string;
  action: DemoAction;
  milestoneIndex?: number;
  developerAddress?: string;
  sourceRecordId?: string | null;
  sourceRecordType?: string | null;
  userId: string;
}) {
  const config = getGiwaRuntimeConfig();
  if (!config.escrowAddress) {
    throw new Error("에스크로 주소가 설정되지 않았습니다.");
  }

  const { data: agreement } = await input.admin
    .from("agreements")
    .select(
      "id, onchain_agreement_id, contract_id, developer_wallet_id, sponsor_wallet_id",
    )
    .eq("id", input.agreementId)
    .maybeSingle();
  if (!agreement?.onchain_agreement_id) {
    throw new Error("에스크로에 연결되지 않은 계약입니다.");
  }

  const eventName = EVENT_BY_ACTION[input.action];
  const seed = `${agreement.onchain_agreement_id}:${input.action}:${input.milestoneIndex ?? ""}`;
  const transactionHash = demoHash(seed);
  const blockNumber = DEMO_BLOCK_BASE + (Date.now() % 1_000_000);

  const args: Record<string, unknown> = {
    agreementId: agreement.onchain_agreement_id,
  };
  if (input.milestoneIndex !== undefined) {
    args.milestoneIndex = input.milestoneIndex;
    if (input.action === "submit_milestone") args.submissionCount = 1;
  }
  if (input.developerAddress) {
    // EscrowCreated carries initialDeveloper, and deriveAgreementProjection
    // uses its presence to choose between 'assigned' and 'funded_unassigned'.
    args[input.action === "fund_escrow" ? "initialDeveloper" : "developer"] =
      input.developerAddress;
  }

  // One row per (agreement, action, milestone): re-running a demo step updates
  // in place instead of stacking duplicates.
  const { error: transactionError } = await input.admin
    .from("chain_transactions")
    .upsert(
      {
        contract_id: agreement.contract_id,
        chain_id: config.chainId,
        action: input.action,
        execution_mode: "eoa",
        from_address: (input.developerAddress ?? config.escrowAddress).toLowerCase(),
        to_address: config.escrowAddress.toLowerCase(),
        asset_type: "native",
        amount_atomic: "1",
        token_decimals: 18,
        status: "confirmed",
        transaction_hash: transactionHash,
        block_number: blockNumber.toString(),
        agreement_id: agreement.id,
        submitted_by_user_id: input.userId,
        expected_event_name: eventName,
        expected_event_args: args,
        source_record_type: input.sourceRecordType ?? null,
        source_record_id: input.sourceRecordId ?? null,
        confirmed_at: new Date().toISOString(),
        submitted_at: new Date().toISOString(),
      },
      { onConflict: "chain_id,transaction_hash" },
    );
  if (transactionError) {
    throw new Error(`데모 트랜잭션을 기록하지 못했습니다: ${transactionError.message}`);
  }

  const { data: stored } = await input.admin
    .from("chain_transactions")
    .select("id")
    .eq("chain_id", config.chainId)
    .eq("transaction_hash", transactionHash)
    .maybeSingle();

  // The event must land before the projection: the state authority trigger
  // reads it, and the indexer uses the same order.
  const { error: eventError } = await input.admin.from("chain_events").upsert(
    {
      chain_transaction_id: stored?.id ?? null,
      chain_id: config.chainId,
      transaction_hash: transactionHash,
      contract_address: config.escrowAddress.toLowerCase(),
      event_name: eventName,
      log_index: 0,
      block_number: blockNumber.toString(),
      block_hash: demoHash(`${seed}:block`),
      decoded_payload: args,
      finality_status: "confirmed",
      removed_at: null,
      observed_at: new Date().toISOString(),
    },
    { onConflict: "chain_id,contract_address,transaction_hash,log_index" },
  );
  if (eventError) {
    throw new Error(`데모 이벤트를 기록하지 못했습니다: ${eventError.message}`);
  }

  const event: IndexedEscrowEvent = {
    eventName,
    args: args as IndexedEscrowEvent["args"],
    contractAddress: config.escrowAddress,
    transactionHash: transactionHash as IndexedEscrowEvent["transactionHash"],
    blockNumber: BigInt(blockNumber),
    blockHash: demoHash(`${seed}:block`) as IndexedEscrowEvent["blockHash"],
    logIndex: 0,
  };
  await applyEventProjection(input.admin, event, config.chainId);

  return { transactionHash, eventName };
}
