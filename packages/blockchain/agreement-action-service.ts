import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  encodeAbiParameters,
  getAddress,
  isHash,
  keccak256,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import {
  jsonSafeWriteIntent,
  prepareAgreementAction,
  transactionValueHex,
  type AgreementAction,
  type AgreementActionContext,
  type AgreementActionRequest,
} from "./agreement-actions";
import {
  getGiwaRuntimeConfig,
  type GiwaRuntimeConfig,
} from "./config";
import { readDojangVerification } from "./dojang";
import { gidanEscrowAbi } from "./escrow";

const ONCHAIN_AGREEMENT_STATES = [
  "none",
  "funded_unassigned",
  "assigned",
  "active",
  "completed",
  "refundable",
  "refunded",
] as const;
const ONCHAIN_MILESTONE_STATES = [
  "pending",
  "submitted",
  "revision_requested",
  "claimable",
  "disputed",
  "resolved",
] as const;

type AgreementRow = {
  id: string;
  source_type: "direct_offer" | "open_rfp";
  sponsor_id: string;
  developer_id: string | null;
  sponsor_wallet_id: string;
  developer_wallet_id: string | null;
  contract_id: string | null;
  state: string;
  onchain_agreement_id: string | null;
  listing_terms_hash: string;
  canonical_listing: unknown;
  agreement_terms_hash: string | null;
  selection_deadline_at: string;
  acceptance_deadline_at: string | null;
};

type MilestoneRow = {
  id: string;
  milestone_index: number;
  amount_atomic: string;
  due_at: string;
  grace_period_seconds: number;
  review_period_seconds: number;
  acceptance_criteria_hash: string;
  state: string;
};

type ContractRow = {
  id: string;
  address: string;
};

type AssignmentPreparation = {
  applicationId: string;
  developerId: string;
  developerWalletId: string;
  eligibilitySnapshotId: string;
  agreementNonce: string;
  canonicalAgreement: Record<string, unknown>;
  canonicalAgreementJson: string;
  agreementTermsHash: string;
  acceptanceDeadlineAt: string;
};

export async function prepareAndStoreAgreementAction(input: {
  admin: SupabaseClient;
  client: PublicClient;
  userId: string;
  agreementId: string;
  request: AgreementActionRequest & {
    sourceRecordId?: string;
  };
  assignment?: AssignmentPreparation;
  config?: GiwaRuntimeConfig;
}) {
  const config = input.config ?? getGiwaRuntimeConfig();
  if (!config.escrowAddress) {
    throw new Error("GIDAN escrow is not deployed in this environment.");
  }

  const { data: agreementData, error: agreementError } =
    await input.admin
      .from("agreements")
      .select(
        "id, source_type, sponsor_id, developer_id, sponsor_wallet_id, developer_wallet_id, contract_id, state, onchain_agreement_id, listing_terms_hash, canonical_listing, agreement_terms_hash, selection_deadline_at, acceptance_deadline_at",
      )
      .eq("id", input.agreementId)
      .maybeSingle();
  if (agreementError || !agreementData) {
    throw new Error("Agreement was not found.");
  }
  const storedAgreement = agreementData as AgreementRow;
  const agreement = effectiveAgreementForPreparation(
    storedAgreement,
    input.request.action,
    input.request.sourceRecordId,
    input.assignment,
  );

  const [{ data: sponsor }, { data: developer }] = await Promise.all([
    input.admin
      .from("sponsors")
      .select("id, user_id, is_verified")
      .eq("id", agreement.sponsor_id)
      .single(),
    agreement.developer_id
      ? input.admin
          .from("developers")
          .select("id, user_id")
          .eq("id", agreement.developer_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const role =
    sponsor?.user_id === input.userId
      ? "sponsor"
      : developer?.user_id === input.userId
        ? "developer"
        : null;
  if (!role) {
    throw new Error("Only an agreement party can prepare this action.");
  }
  if (input.request.action === "fund_escrow" && !sponsor?.is_verified) {
    throw new Error("Sponsor verification is required before escrow funding.");
  }
  if (input.request.action === "fund_escrow") {
    await assertCanonicalAttachmentsRegistered(input.admin, agreement);
  }

  const callerWalletId =
    role === "sponsor"
      ? agreement.sponsor_wallet_id
      : agreement.developer_wallet_id;
  if (!callerWalletId) {
    throw new Error("Agreement wallet is not assigned.");
  }

  const walletIds = [
    agreement.sponsor_wallet_id,
    agreement.developer_wallet_id,
  ].filter((value): value is string => Boolean(value));
  const { data: walletRows } = await input.admin
    .from("wallets")
    .select("id, user_id, address, verified_at")
    .in("id", walletIds);
  const walletById = new Map(
    (walletRows ?? []).map((wallet) => [wallet.id, wallet]),
  );
  const callerWallet = walletById.get(callerWalletId);
  const sponsorWallet = walletById.get(agreement.sponsor_wallet_id);
  const developerWallet = agreement.developer_wallet_id
    ? walletById.get(agreement.developer_wallet_id)
    : null;
  if (
    !callerWallet ||
    callerWallet.user_id !== input.userId ||
    !callerWallet.verified_at ||
    !sponsorWallet
  ) {
    throw new Error("The agreement wallet is not SIWE-verified.");
  }

  const callerAddress = getAddress(callerWallet.address);
  const sponsorAddress = getAddress(sponsorWallet.address);
  const developerAddress = developerWallet
    ? getAddress(developerWallet.address)
    : null;
  const { data: contractData } = await input.admin
    .from("blockchain_contracts")
    .select("id, address")
    .eq("chain_id", config.chainId)
    .eq("address", config.escrowAddress.toLowerCase())
    .eq("name", "GidanMilestoneEscrowV1")
    .eq("is_active", true)
    .maybeSingle();
  if (!contractData) {
    throw new Error("Approved active escrow deployment is missing.");
  }
  const contract = contractData as ContractRow;

  const listingTermsHash = requiredHash(
    agreement.listing_terms_hash,
    "listing terms hash",
  );
  const onchainAgreementId = agreement.onchain_agreement_id
    ? requiredHash(agreement.onchain_agreement_id, "agreement ID")
    : deriveOnchainAgreementId(
        config,
        config.escrowAddress,
        sponsorAddress,
        listingTermsHash,
      );
  const contractDerivedAgreementId = (await input.client.readContract({
    address: config.escrowAddress,
    abi: gidanEscrowAbi,
    functionName: "deriveAgreementId",
    args: [sponsorAddress, listingTermsHash],
  })) as Hex;
  if (
    contractDerivedAgreementId.toLowerCase() !==
    onchainAgreementId.toLowerCase()
  ) {
    throw new Error(
      "Local canonical agreement ID does not match the deployed escrow.",
    );
  }
  if (!agreement.onchain_agreement_id) {
    const { error } = await input.admin
      .from("agreements")
      .update({
        onchain_agreement_id: onchainAgreementId,
        contract_id: contract.id,
      })
      .eq("id", agreement.id)
      .is("onchain_agreement_id", null);
    if (error) {
      throw new Error("Cannot bind the agreement to the escrow deployment.");
    }
  }

  const { data: milestoneData, error: milestoneError } =
    await input.admin
      .from("agreement_milestones")
      .select(
        "id, milestone_index, amount_atomic, due_at, grace_period_seconds, review_period_seconds, acceptance_criteria_hash, state",
      )
      .eq("agreement_id", agreement.id)
      .order("milestone_index", { ascending: true });
  if (milestoneError || !milestoneData?.length) {
    throw new Error("Agreement milestones are missing.");
  }
  const milestones = milestoneData as MilestoneRow[];
  const isFunding = input.request.action === "fund_escrow";
  let authoritativeState = agreement.state;
  let currentMilestoneIndex = 0;
  let claimableAmount = 0n;
  let acceptanceVerificationSnapshotId: string | null = null;

  if (isFunding) {
    let escrowExists = false;
    try {
      await input.client.readContract({
        address: config.escrowAddress,
        abi: gidanEscrowAbi,
        functionName: "getAgreement",
        args: [onchainAgreementId],
      });
      escrowExists = true;
    } catch (error) {
      if (!isAgreementNotFoundError(error)) {
        throw error;
      }
    }
    if (escrowExists) {
      throw new Error("Escrow already exists for this agreement.");
    }
  } else {
    const onchain = (await input.client.readContract({
      address: config.escrowAddress,
      abi: gidanEscrowAbi,
      functionName: "getAgreement",
      args: [onchainAgreementId],
    })) as unknown as { state: number; currentMilestone: number };
    authoritativeState =
      ONCHAIN_AGREEMENT_STATES[onchain.state] ?? "none";
    currentMilestoneIndex = onchain.currentMilestone;

    if (authoritativeState === "none") {
      throw new Error("Escrow is not funded on GIWA.");
    }

    const currentMilestone = milestones.find(
      (milestone) =>
        milestone.milestone_index === currentMilestoneIndex,
    );
    if (currentMilestone) {
      const onchainMilestone = (await input.client.readContract({
        address: config.escrowAddress,
        abi: gidanEscrowAbi,
        functionName: "getMilestone",
        args: [onchainAgreementId, currentMilestoneIndex],
      })) as unknown as { state: number };
      currentMilestone.state =
        ONCHAIN_MILESTONE_STATES[onchainMilestone.state] ??
        currentMilestone.state;
    }
  }

  if (input.request.action === "withdraw_payment") {
    claimableAmount = (await input.client.readContract({
      address: config.escrowAddress,
      abi: gidanEscrowAbi,
      functionName: "claimable",
      args: [callerAddress],
    })) as bigint;
  }

  const request = await bindEvidenceRecord(
    input.admin,
    input.userId,
    agreement,
    milestones,
    input.request,
  );

  if (request.action === "accept_agreement") {
    const verification = await readDojangVerification(callerAddress, {
      client: input.client,
      config,
    });
    if (!verification.isVerified) {
      throw new Error("Current Dojang verification is required.");
    }
    const { data: snapshot, error: snapshotError } = await input.admin
      .from("wallet_verification_snapshots")
      .insert({
        wallet_id: callerWallet.id,
        chain_id: verification.chainId,
        verifier_address:
          verification.verifierAddress.toLowerCase(),
        attester_id: verification.attesterId.toLowerCase(),
        assurance_label: verification.assurance,
        is_verified: true,
        observed_block_number:
          verification.observedBlockNumber.toString(),
        observed_block_hash:
          verification.observedBlockHash?.toLowerCase() ?? null,
        checked_at: verification.checkedAt,
      })
      .select("id")
      .single();
    if (snapshotError || !snapshot) {
      throw new Error("Cannot record the current Dojang verification.");
    }
    acceptanceVerificationSnapshotId = snapshot.id;
  }

  const context: AgreementActionContext = {
    role,
    state: authoritativeState,
    sourceType: agreement.source_type,
    onchainAgreementId,
    sponsorAddress,
    developerAddress,
    listingTermsHash,
    agreementTermsHash: agreement.agreement_terms_hash
      ? requiredHash(
          agreement.agreement_terms_hash,
          "agreement terms hash",
        )
      : null,
    selectionDeadline: unixSeconds(agreement.selection_deadline_at),
    acceptanceDeadline: agreement.acceptance_deadline_at
      ? unixSeconds(agreement.acceptance_deadline_at)
      : null,
    milestones: milestones.map((milestone) => ({
      id: milestone.id,
      index: milestone.milestone_index,
      amountAtomic: BigInt(milestone.amount_atomic),
      dueAt: unixSeconds(milestone.due_at),
      gracePeriodSeconds: milestone.grace_period_seconds,
      reviewPeriodSeconds: milestone.review_period_seconds,
      acceptanceCriteriaHash: requiredHash(
        milestone.acceptance_criteria_hash,
        "acceptance criteria hash",
      ),
      state: milestone.state,
    })),
    currentMilestoneIndex,
    callerAddress,
    claimableAmount,
  };
  const prepared = prepareAgreementAction(context, request, config);
  await input.client.call({
    account: callerAddress,
    to: config.escrowAddress,
    data: prepared.calldata,
    value: prepared.intent.value,
  });

  await input.admin
    .from("chain_transactions")
    .update({
      status: "cancelled",
      failure_reason: "Superseded by a newer wallet intent",
    })
    .eq("submitted_by_user_id", input.userId)
    .eq("agreement_id", agreement.id)
    .eq("action", request.action)
    .eq("status", "wallet_confirming");

  const sourceRecord = sourceRecordForRequest(
    request.action,
    input.request.sourceRecordId,
  );
  const { data: transaction, error: transactionError } =
    await input.admin
      .from("chain_transactions")
      .insert({
        contract_id: contract.id,
        chain_id: config.chainId,
        action: request.action,
        from_address: callerAddress.toLowerCase(),
        to_address: config.escrowAddress.toLowerCase(),
        asset_type: "native",
        token_address: null,
        amount_atomic: prepared.amountAtomic.toString(),
        token_decimals: 18,
        status: "wallet_confirming",
        agreement_id: agreement.id,
        agreement_milestone_id: prepared.milestoneId,
        submitted_by_user_id: input.userId,
        calldata: prepared.calldata.toLowerCase(),
        expected_event_name: prepared.intent.expectedEvent,
        expected_event_args: prepared.expectedArgs,
        source_record_type: sourceRecord?.type ?? null,
        source_record_id: sourceRecord?.id ?? null,
        verification_snapshot_id:
          acceptanceVerificationSnapshotId,
        write_intent: jsonSafeWriteIntent(prepared.intent),
        assignment_payload:
          request.action === "assign_developer"
            ? input.assignment ?? null
            : null,
      })
      .select("id, intent_nonce")
      .single();
  if (transactionError || !transaction) {
    throw new Error("Cannot persist the wallet transaction intent.");
  }

  try {
    await bindPreparedTransaction(
      input.admin,
      request.action,
      input.request.sourceRecordId,
      transaction.id,
    );
  } catch (error) {
    await input.admin
      .from("chain_transactions")
      .update({
        status: "cancelled",
        failure_reason: "Evidence or assurance binding failed",
      })
      .eq("id", transaction.id)
      .eq("status", "wallet_confirming");
    throw error;
  }

  const counterpartyWallet =
    role === "sponsor" ? developerWallet : sponsorWallet;
  const { data: counterpartyWalletName } = counterpartyWallet
    ? await input.admin
        .from("wallet_names")
        .select("name, resolved_address, expires_at")
        .eq("wallet_id", counterpartyWallet.id)
        .eq("namespace", "up.id")
        .maybeSingle()
    : { data: null };
  const counterpartyName =
    counterpartyWalletName &&
    counterpartyWalletName.resolved_address ===
      counterpartyWallet?.address &&
    (!counterpartyWalletName.expires_at ||
      Date.parse(counterpartyWalletName.expires_at) > Date.now())
      ? counterpartyWalletName.name
      : null;

  return {
    transactionId: transaction.id,
    intentNonce: transaction.intent_nonce,
    request: {
      from: callerAddress,
      to: config.escrowAddress,
      data: prepared.calldata,
      value: transactionValueHex(prepared.intent.value),
      chainId: config.chainId,
    },
    preview: {
      ...prepared.preview,
      counterpartyName,
    },
  };
}

function effectiveAgreementForPreparation(
  agreement: AgreementRow,
  action: AgreementAction,
  sourceRecordId: string | undefined,
  assignment: AssignmentPreparation | undefined,
) {
  if (action !== "assign_developer") {
    if (assignment) {
      throw new Error("Assignment preparation is only valid for selection.");
    }
    return agreement;
  }
  if (
    !assignment ||
    sourceRecordId !== assignment.applicationId ||
    agreement.source_type !== "open_rfp" ||
    agreement.state !== "funded_unassigned"
  ) {
    throw new Error("A bound Open RFP assignment is required.");
  }

  return {
    ...agreement,
    developer_id: assignment.developerId,
    developer_wallet_id: assignment.developerWalletId,
    agreement_terms_hash: assignment.agreementTermsHash,
    acceptance_deadline_at: assignment.acceptanceDeadlineAt,
  };
}

function deriveOnchainAgreementId(
  config: GiwaRuntimeConfig,
  contractAddress: Address,
  sponsorAddress: Address,
  listingTermsHash: Hex,
) {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "bytes32" },
      ],
      [
        BigInt(config.chainId),
        contractAddress,
        sponsorAddress,
        listingTermsHash,
      ],
    ),
  );
}

async function bindEvidenceRecord(
  admin: SupabaseClient,
  userId: string,
  agreement: AgreementRow,
  milestones: MilestoneRow[],
  request: AgreementActionRequest & { sourceRecordId?: string },
): Promise<AgreementActionRequest> {
  const milestone = milestones.find(
    (candidate) =>
      candidate.milestone_index === request.milestoneIndex,
  );
  if (
    ![
      "submit_milestone",
      "request_revision",
      "open_dispute",
    ].includes(request.action)
  ) {
    return request;
  }
  if (!milestone || !request.sourceRecordId) {
    throw new Error("An append-only evidence record is required.");
  }

  if (request.action === "submit_milestone") {
    const { data } = await admin
      .from("milestone_submissions")
      .select("evidence_hash, developers!inner(user_id)")
      .eq("id", request.sourceRecordId)
      .eq("agreement_milestone_id", milestone.id)
      .eq("developers.user_id", userId)
      .maybeSingle();
    if (!data) throw new Error("Milestone evidence was not found.");
    return {
      ...request,
      evidenceHash: requiredHash(data.evidence_hash, "evidence hash"),
    };
  }

  if (request.action === "request_revision") {
    const { data } = await admin
      .from("revision_requests")
      .select("reason_hash, sponsors!inner(user_id)")
      .eq("id", request.sourceRecordId)
      .eq("agreement_milestone_id", milestone.id)
      .eq("sponsors.user_id", userId)
      .maybeSingle();
    if (!data) throw new Error("Revision request was not found.");
    return {
      ...request,
      reasonHash: requiredHash(data.reason_hash, "revision reason hash"),
    };
  }

  const { data } = await admin
    .from("disputes")
    .select("evidence_hash, reason_code, opened_by_user_id")
    .eq("id", request.sourceRecordId)
    .eq("agreement_milestone_id", milestone.id)
    .eq("opened_by_user_id", userId)
    .maybeSingle();
  if (!data) throw new Error("Dispute evidence was not found.");
  return {
    ...request,
    evidenceHash: requiredHash(data.evidence_hash, "dispute evidence hash"),
    reasonCode: data.reason_code,
  };
}

function requiredHash(value: string, label: string) {
  if (!isHash(value) || /^0x0{64}$/i.test(value)) {
    throw new Error(`${label} must be a non-zero bytes32 value.`);
  }
  return value.toLowerCase() as Hex;
}

function unixSeconds(value: string) {
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) {
    throw new Error("Agreement deadline is invalid.");
  }
  return BigInt(Math.floor(milliseconds / 1000));
}

async function assertCanonicalAttachmentsRegistered(
  admin: SupabaseClient,
  agreement: AgreementRow,
) {
  const listing = agreement.canonical_listing;
  if (!listing || typeof listing !== "object") {
    throw new Error("Canonical listing is invalid.");
  }
  const attachments = (
    listing as {
      attachments?: Array<{
        contentSha256?: unknown;
        contentType?: unknown;
        fileName?: unknown;
        fileSize?: unknown;
      }>;
    }
  ).attachments;
  if (!attachments || attachments.length === 0) return;

  const manifest = attachments.map((attachment) => {
    if (
      typeof attachment.contentSha256 !== "string" ||
      typeof attachment.contentType !== "string" ||
      typeof attachment.fileName !== "string" ||
      typeof attachment.fileSize !== "string"
    ) {
      throw new Error("Canonical attachment manifest is invalid.");
    }
    return {
      contentSha256: attachment.contentSha256,
      contentType: attachment.contentType,
      fileName: attachment.fileName,
      fileSize: attachment.fileSize,
    };
  });
  const { data: registered, error } = await admin
    .from("agreement_offer_attachments")
    .select("content_sha256, content_type, file_name, file_size")
    .eq("agreement_id", agreement.id)
    .in(
      "content_sha256",
      manifest.map(({ contentSha256 }) => contentSha256),
    );
  if (error) {
    throw new Error("Cannot verify canonical agreement attachments.");
  }
  const matches = manifest.every((expected) =>
    (registered ?? []).some(
      (actual) =>
        actual.content_sha256 === expected.contentSha256 &&
        actual.content_type === expected.contentType &&
        actual.file_name === expected.fileName &&
        String(actual.file_size) === expected.fileSize,
    ),
  );
  if (!matches || registered?.length !== manifest.length) {
    throw new Error(
      "Every canonical attachment must be uploaded before escrow funding.",
    );
  }
}

export function isAgreementAction(value: unknown): value is AgreementAction {
  return (
    typeof value === "string" &&
    [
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
      "mark_refundable",
      "refund_payment",
      "withdraw_payment",
    ].includes(value)
  );
}

function isAgreementNotFoundError(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    if (
      current instanceof Error &&
      /AgreementNotFound/u.test(current.message)
    ) {
      return true;
    }
    current =
      typeof current === "object" &&
      current !== null &&
      "cause" in current
        ? current.cause
        : null;
  }
  return false;
}

function sourceRecordForRequest(
  action: AgreementAction,
  sourceRecordId: string | undefined,
) {
  if (!sourceRecordId) return null;
  if (action === "submit_milestone") {
    return { type: "milestone_submission", id: sourceRecordId };
  }
  if (action === "request_revision") {
    return { type: "revision_request", id: sourceRecordId };
  }
  if (action === "open_dispute") {
    return { type: "dispute", id: sourceRecordId };
  }
  if (action === "assign_developer") {
    return { type: "quest_application", id: sourceRecordId };
  }
  return null;
}

async function bindPreparedTransaction(
  admin: SupabaseClient,
  action: AgreementAction,
  sourceRecordId: string | undefined,
  transactionId: string,
) {
  if (!sourceRecordId) return;

  const target =
    action === "submit_milestone"
      ? {
          table: "milestone_submissions",
          column: "chain_transaction_id",
        }
      : action === "request_revision"
        ? {
            table: "revision_requests",
            column: "chain_transaction_id",
          }
        : action === "open_dispute"
          ? {
              table: "disputes",
              column: "opened_chain_transaction_id",
            }
          : null;
  if (!target) return;

  const { error } = await admin
    .from(target.table)
    .update({
      [target.column]: transactionId,
      intent_status: "prepared",
    })
    .eq("id", sourceRecordId)
    .is(target.column, null);
  if (error) {
    throw new Error("Cannot bind evidence to the transaction intent.");
  }
}
