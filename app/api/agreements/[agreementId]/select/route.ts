import { NextResponse, type NextRequest } from "next/server";
import { getAddress } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
} from "@/packages/blockchain/config";
import { prepareAndStoreAgreementAction } from "@/packages/blockchain/agreement-action-service";
import {
  canonicalizeAgreement,
  createApplicationNonce,
} from "@/packages/domain/canonical-agreement";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ agreementId: string }>;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 },
    );
  }
  let body: {
    applicationId?: unknown;
    acceptanceDeadline?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }
  if (
    typeof body.applicationId !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(body.applicationId)
  ) {
    return NextResponse.json(
      { error: "지원서 식별자가 올바르지 않습니다." },
      { status: 400 },
    );
  }

  const { agreementId } = await context.params;
  const admin = createSupabaseAdminClient();
  try {
    const acceptanceMilliseconds = Date.parse(
      String(body.acceptanceDeadline ?? ""),
    );
    if (
      !Number.isFinite(acceptanceMilliseconds) ||
      acceptanceMilliseconds <= Date.now()
    ) {
      throw new Error("수락 마감은 현재보다 이후여야 합니다.");
    }
    const acceptanceDeadline = new Date(
      acceptanceMilliseconds,
    ).toISOString();
    const { data: agreement } = await admin
      .from("agreements")
      .select(
        "id, source_type, state, sponsor_id, sponsor_wallet_id, challenge_quest_id, selected_application_id, listing_terms_hash, selection_deadline_at",
      )
      .eq("id", agreementId)
      .eq("source_type", "open_rfp")
      .eq("state", "funded_unassigned")
      .maybeSingle();
    if (!agreement) {
      throw new Error("선정 가능한 funded Open RFP가 아닙니다.");
    }
    if (
      Date.parse(agreement.selection_deadline_at) <= Date.now() ||
      acceptanceMilliseconds >
        Date.parse(agreement.selection_deadline_at)
    ) {
      throw new Error("수락 마감은 유효한 선정 기간 안에 있어야 합니다.");
    }
    const { data: sponsor } = await admin
      .from("sponsors")
      .select("user_id")
      .eq("id", agreement.sponsor_id)
      .maybeSingle();
    if (sponsor?.user_id !== user.id) {
      throw new Error("이 Open RFP의 후원사만 개발자를 선정할 수 있습니다.");
    }
    const { data: activeAssignment } = await admin
      .from("chain_transactions")
      .select(
        "id, intent_nonce, status, from_address, to_address, calldata, expected_event_name, expected_event_args, write_intent, source_record_id",
      )
      .eq("agreement_id", agreement.id)
      .eq("action", "assign_developer")
      .in("status", [
        "wallet_confirming",
        "submitted",
        "preconfirmed",
        "confirmed",
        "safe",
      ])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    // A broadcast assignment owns the agreement until it confirms or fails --
    // superseding it would race the chain. A merely prepared one does not: the
    // sponsor may have declined the wallet popup, and refusing here used to make
    // applicant replacement impossible forever. prepareAndStoreAgreementAction
    // cancels the stale intent before inserting the new one, which is also what
    // keeps chain_transactions_one_wallet_assignment_intent_idx satisfied.
    if (activeAssignment && activeAssignment.status !== "wallet_confirming") {
      throw new Error(
        activeAssignment.source_record_id === body.applicationId
          ? "이 지원자의 온체인 선정이 이미 제출되어 확정을 기다리고 있습니다."
          : "다른 지원자의 온체인 선정이 이미 전송되어 확정을 기다리고 있습니다. 결과를 먼저 확인해 주세요.",
      );
    }
    const reusableAssignment =
      activeAssignment &&
      activeAssignment.source_record_id === body.applicationId
        ? activeAssignment
        : null;

    const { data: application } = await admin
      .from("quest_applications")
      .select(
        "id, developer_id, developer_wallet_id, eligibility_snapshot_id, status",
      )
      .eq("id", body.applicationId)
      .eq("challenge_quest_id", agreement.challenge_quest_id)
      .in("status", ["submitted", "shortlisted"])
      .maybeSingle();
    if (!application) {
      throw new Error("선정 가능한 지원서를 찾지 못했습니다.");
    }
    const [{ data: eligibility }, { data: developerWallet }, { data: sponsorWallet }] =
      await Promise.all([
        admin
          .from("developer_eligibility")
          .select("id, status, eligible_until")
          .eq("id", application.eligibility_snapshot_id)
          .maybeSingle(),
        admin
          .from("wallets")
          .select("id, address, verified_at")
          .eq("id", application.developer_wallet_id)
          .maybeSingle(),
        admin
          .from("wallets")
          .select("id, address, verified_at")
          .eq("id", agreement.sponsor_wallet_id)
          .maybeSingle(),
      ]);
    if (
      !eligibility ||
      eligibility.status !== "verified" ||
      Date.parse(eligibility.eligible_until) <= Date.now() ||
      !developerWallet?.verified_at ||
      !sponsorWallet?.verified_at
    ) {
      throw new Error("지원자의 현재 자격 또는 계약 지갑이 유효하지 않습니다.");
    }

    // Only now, after the application is confirmed still open and the developer
    // still eligible with a verified wallet, may a stored intent be handed back.
    // Returning it before these checks let a withdrawn applicant or an expired
    // eligibility snapshot stay signable indefinitely.
    if (reusableAssignment) {
      const writeIntent = reusableAssignment.write_intent as {
        chainId?: number;
        contractAddress?: string;
        contractVersion?: string;
        network?: string;
        value?: string | null;
      } | null;
      const expectedArgs = reusableAssignment.expected_event_args as {
        developer?: string;
      } | null;
      return NextResponse.json(
        {
          transactionId: reusableAssignment.id,
          intentNonce: reusableAssignment.intent_nonce,
          request: {
            from: reusableAssignment.from_address,
            to: reusableAssignment.to_address,
            data: reusableAssignment.calldata,
            ...(writeIntent?.value && BigInt(writeIntent.value) > 0n
              ? { value: `0x${BigInt(writeIntent.value).toString(16)}` }
              : {}),
            chainId: writeIntent?.chainId ?? getGiwaRuntimeConfig().chainId,
          },
          preview: {
            network: writeIntent?.network ?? "GIWA Sepolia",
            contractAddress:
              writeIntent?.contractAddress ?? reusableAssignment.to_address,
            contractVersion:
              writeIntent?.contractVersion ?? "GidanMilestoneEscrowV1",
            action: "assign_developer",
            callerAddress: reusableAssignment.from_address,
            counterpartyAddress: expectedArgs?.developer ?? null,
            amountAtomic: "0",
            expectedEvent:
              reusableAssignment.expected_event_name ?? "DeveloperAssigned",
          },
        },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

    const agreementNonce = createApplicationNonce();
    const canonicalAgreement = canonicalizeAgreement({
      developer: getAddress(developerWallet.address),
      listingTermsHash: agreement.listing_terms_hash,
      nonce: agreementNonce,
      selectedApplicationId: application.id,
      sourceRecordId: agreement.challenge_quest_id,
      sourceType: "open_rfp",
      sponsor: getAddress(sponsorWallet.address),
      termsRevision: 1,
    });

    const config = getGiwaRuntimeConfig();
    const prepared = await prepareAndStoreAgreementAction({
      admin,
      client: createGiwaPublicClient(config),
      userId: user.id,
      agreementId: agreement.id,
      request: {
        action: "assign_developer",
        sourceRecordId: application.id,
      },
      assignment: {
        applicationId: application.id,
        developerId: application.developer_id,
        developerWalletId: application.developer_wallet_id,
        eligibilitySnapshotId: eligibility.id,
        agreementNonce,
        canonicalAgreement: canonicalAgreement.value,
        canonicalAgreementJson: canonicalAgreement.canonicalJson,
        agreementTermsHash: canonicalAgreement.hash,
        acceptanceDeadlineAt: acceptanceDeadline,
      },
      config,
    });
    return NextResponse.json(prepared, {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "개발자 선정을 준비하지 못했습니다.",
      },
      { status: 409 },
    );
  }
}
