import { NextResponse, type NextRequest } from "next/server";
import {
  encodeFunctionData,
  getAddress,
  keccak256,
  numberToHex,
  stringToHex,
} from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
} from "@/packages/blockchain/config";
import {
  gidanEscrowAbi,
  createEscrowWriteIntent,
} from "@/packages/blockchain/escrow";
import {
  canonicalJsonStringify,
  hashCanonicalJson,
} from "@/packages/domain/canonical-agreement";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ disputeId: string }>;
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
  const { data: administrator } = await supabase
    .from("users")
    .select("id")
    .eq("id", user.id)
    .eq("role", "admin")
    .maybeSingle();
  if (!administrator) {
    return NextResponse.json(
      { error: "관리자 권한이 필요합니다." },
      { status: 403 },
    );
  }

  let body: {
    developerAmountAtomic?: unknown;
    sponsorRefundAtomic?: unknown;
    rationale?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  const { disputeId } = await context.params;
  const admin = createSupabaseAdminClient();
  try {
    const developerAmount = atomicAmount(
      body.developerAmountAtomic,
      "개발자 지급액",
    );
    const sponsorRefund = atomicAmount(
      body.sponsorRefundAtomic,
      "후원사 환불액",
    );
    const rationale = text(body.rationale, 20_000, "중재 근거");
    const { data: dispute } = await admin
      .from("disputes")
      .select(
        "id, status, agreement_milestone_id, evidence_hash, agreement_milestones!inner(id, milestone_index, amount_atomic, agreement_id, agreements!inner(id, onchain_agreement_id))",
      )
      .eq("id", disputeId)
      // The on-chain resolveDispute simulation would revert anyway, but failing
      // here keeps an unsigned intent from consuming a Safe proposal slot.
      .eq("intent_status", "confirmed")
      .in("status", ["open", "under_review"])
      .maybeSingle();
    if (!dispute) {
      throw new Error("검토 가능한 분쟁을 찾지 못했습니다.");
    }
    const milestone = dispute.agreement_milestones as unknown as {
      id: string;
      milestone_index: number;
      amount_atomic: string;
      agreement_id: string;
      agreements: {
        id: string;
        onchain_agreement_id: string | null;
      };
    };
    const milestoneAmount = BigInt(milestone.amount_atomic);
    if (developerAmount + sponsorRefund !== milestoneAmount) {
      throw new Error(
        "개발자 지급액과 후원사 환불액의 합이 마일스톤 금액과 정확히 같아야 합니다.",
      );
    }
    if (!milestone.agreements.onchain_agreement_id) {
      throw new Error("온체인 agreement ID가 없습니다.");
    }

    const config = getGiwaRuntimeConfig();
    if (!config.escrowAddress) {
      throw new Error("GIDAN 에스크로 배포 주소가 설정되지 않았습니다.");
    }
    const safeValue = process.env.GIDAN_SAFE_ADDRESS?.trim();
    if (!safeValue) {
      throw new Error("GIDAN_SAFE_ADDRESS가 설정되지 않았습니다.");
    }
    const safeAddress = getAddress(safeValue);
    const client = createGiwaPublicClient(config);
    const arbiterRole = keccak256(stringToHex("ARBITER_ROLE"));
    const hasArbiterRole = await client.readContract({
      address: config.escrowAddress,
      abi: gidanEscrowAbi,
      functionName: "hasRole",
      args: [arbiterRole, safeAddress],
    });
    if (!hasArbiterRole) {
      throw new Error("설정된 Safe가 온체인 ARBITER_ROLE을 갖고 있지 않습니다.");
    }

    const resolutionDocument = {
      agreementId: milestone.agreements.onchain_agreement_id,
      developerAmountAtomic: developerAmount.toString(),
      disputeEvidenceHash: dispute.evidence_hash,
      disputeId: dispute.id,
      milestoneIndex: milestone.milestone_index,
      nonce: crypto.randomUUID(),
      rationale: rationale.normalize("NFC"),
      schema: "gidan.dispute-resolution.v1",
      sponsorRefundAtomic: sponsorRefund.toString(),
    };
    const resolutionHash = hashCanonicalJson(
      canonicalJsonStringify(resolutionDocument),
    );
    const args = [
      milestone.agreements.onchain_agreement_id,
      milestone.milestone_index,
      developerAmount,
      sponsorRefund,
      resolutionHash,
    ] as const;
    const calldata = encodeFunctionData({
      abi: gidanEscrowAbi,
      functionName: "resolveDispute",
      args,
    });
    await client.call({
      account: safeAddress,
      to: config.escrowAddress,
      data: calldata,
    });
    const intent = createEscrowWriteIntent(
      {
        functionName: "resolveDispute",
        args,
        expectedEvent: "DisputeResolved",
      },
      config,
    );

    const { data: contract } = await admin
      .from("blockchain_contracts")
      .select("id")
      .eq("chain_id", config.chainId)
      .eq("address", config.escrowAddress.toLowerCase())
      .eq("name", "GidanMilestoneEscrowV1")
      .eq("is_active", true)
      .maybeSingle();
    if (!contract) {
      throw new Error("승인된 활성 에스크로 배포가 없습니다.");
    }
    await admin
      .from("chain_transactions")
      .update({
        status: "cancelled",
        failure_reason: "Superseded by a newer Safe resolution intent",
      })
      .eq("action", "resolve_dispute")
      .eq("source_record_type", "dispute")
      .eq("source_record_id", dispute.id)
      .eq("status", "wallet_confirming");
    const { data: transaction, error: transactionError } = await admin
      .from("chain_transactions")
      .insert({
        contract_id: contract.id,
        chain_id: config.chainId,
        action: "resolve_dispute",
        // from_address is the escrow's msg.sender, which is the Safe. It is
        // deliberately not the address that will broadcast the transaction --
        // see packages/blockchain/safe-execution.ts.
        execution_mode: "safe",
        from_address: safeAddress.toLowerCase(),
        to_address: config.escrowAddress.toLowerCase(),
        asset_type: "native",
        amount_atomic: milestoneAmount.toString(),
        token_decimals: 18,
        status: "wallet_confirming",
        agreement_id: milestone.agreement_id,
        agreement_milestone_id: milestone.id,
        submitted_by_user_id: user.id,
        calldata: calldata.toLowerCase(),
        expected_event_name: "DisputeResolved",
        expected_event_args: {
          agreementId: milestone.agreements.onchain_agreement_id,
          milestoneIndex: milestone.milestone_index,
          developerAmount: developerAmount.toString(),
          sponsorRefund: sponsorRefund.toString(),
          resolutionHash,
        },
        source_record_type: "dispute",
        source_record_id: dispute.id,
        write_intent: {
          ...intent,
          args: args.map((value) =>
            typeof value === "bigint" ? value.toString() : value,
          ),
          value: null,
        },
      })
      .select("id, intent_nonce")
      .single();
    if (transactionError || !transaction) {
      throw new Error("Safe 트랜잭션 요청을 저장하지 못했습니다.");
    }

    const { error: disputeError } = await admin
      .from("disputes")
      .update({
        status: "under_review",
        resolution_document_hash: resolutionHash,
        developer_amount_atomic: developerAmount.toString(),
        sponsor_refund_atomic: sponsorRefund.toString(),
      })
      .eq("id", dispute.id)
      .in("status", ["open", "under_review"]);
    if (disputeError) {
      await admin
        .from("chain_transactions")
        .update({ status: "cancelled" })
        .eq("id", transaction.id);
      throw new Error("분쟁 해결 제안을 저장하지 못했습니다.");
    }
    await admin.from("case_actions").insert({
      dispute_id: dispute.id,
      actor_user_id: user.id,
      action_type: "resolution_proposed",
      chain_transaction_id: transaction.id,
      body: rationale,
      payload: {
        transactionId: transaction.id,
        resolutionHash,
        developerAmountAtomic: developerAmount.toString(),
        sponsorRefundAtomic: sponsorRefund.toString(),
      },
    });

    return NextResponse.json(
      {
        transactionId: transaction.id,
        intentNonce: transaction.intent_nonce,
        safeTransaction: {
          chainId: config.chainId,
          from: safeAddress,
          to: config.escrowAddress,
          data: calldata,
          value: numberToHex(0),
        },
        expectedEvent: "DisputeResolved",
        resolutionHash,
      },
      { status: 201 },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Safe 분쟁 해결 요청을 준비하지 못했습니다.",
      },
      { status: 409 },
    );
  }
}

function atomicAmount(value: unknown, label: string) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error(`${label}은 0 이상의 atomic 정수여야 합니다.`);
  }
  return BigInt(value);
}

function text(value: unknown, max: number, label: string) {
  if (typeof value !== "string") throw new Error(`${label}가 필요합니다.`);
  const normalized = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (normalized.length === 0 || normalized.length > max) {
    throw new Error(`${label}의 길이가 올바르지 않습니다.`);
  }
  return normalized;
}
