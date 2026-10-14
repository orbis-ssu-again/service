import { NextResponse, type NextRequest } from "next/server";
import { getAddress, isAddressEqual, isHash, type Hash, type Hex } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaFlashblocksClient,
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
  giwaExplorerTransactionUrl,
} from "@/packages/blockchain/config";
import { hasFlashblockPreconfirmation } from "@/packages/blockchain/escrow";
import { canReportIntentTransaction } from "@/packages/auth/chain-intent-access";
import { updateSourceRecordIntent } from "@/packages/blockchain/source-record-intent";
import {
  assertSafeExecutionTransaction,
  getGidanSafeAddress,
} from "@/packages/blockchain/safe-execution";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ transactionId: string }>;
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

  let body: { transactionHash?: unknown };
  try {
    body = (await request.json()) as { transactionHash?: unknown };
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }
  if (
    typeof body.transactionHash !== "string" ||
    !isHash(body.transactionHash)
  ) {
    return NextResponse.json(
      { error: "올바른 트랜잭션 해시가 필요합니다." },
      { status: 400 },
    );
  }

  const { transactionId } = await context.params;
  const admin = createSupabaseAdminClient();
  const { data: intent } = await admin
    .from("chain_transactions")
    .select(
      "id, status, transaction_hash, contract_id, chain_id, action, execution_mode, from_address, to_address, asset_type, token_address, amount_atomic, token_decimals, payment_id, agreement_id, agreement_milestone_id, submitted_by_user_id, calldata, expected_event_name, expected_event_args, source_record_type, source_record_id, verification_snapshot_id, write_intent, assignment_payload",
    )
    .eq("id", transactionId)
    .maybeSingle();
  if (
    !intent ||
    !(await canReportIntentTransaction({ admin, userId: user.id, intent }))
  ) {
    return NextResponse.json(
      { error: "지갑 요청을 찾지 못했습니다." },
      { status: 404 },
    );
  }
  const isReplacement =
    ["submitted", "preconfirmed", "confirmed", "safe", "finalized"].includes(
      intent.status,
    ) && intent.transaction_hash !== body.transactionHash.toLowerCase();
  if (
    ["submitted", "preconfirmed", "confirmed", "safe", "finalized"].includes(
      intent.status,
    )
  ) {
    const storedHash = intent.transaction_hash;
    if (storedHash?.toLowerCase() === body.transactionHash.toLowerCase()) {
      const config = getGiwaRuntimeConfig();
      return NextResponse.json({
        transactionId: intent.id,
        transactionHash: storedHash,
        status: intent.status,
        explorerUrl: giwaExplorerTransactionUrl(
          storedHash as Hash,
          config,
        ),
      });
    }
  }
  if (
    intent.status !== "wallet_confirming" &&
    !(
      isReplacement &&
      ["submitted", "preconfirmed"].includes(intent.status)
    )
  ) {
    return NextResponse.json(
      { error: "이미 처리되었거나 취소된 지갑 요청입니다." },
      { status: 409 },
    );
  }

  const hash = body.transactionHash as Hash;
  const config = getGiwaRuntimeConfig();
  const normalClient = createGiwaPublicClient(config);
  const flashClient = createGiwaFlashblocksClient(config);
  const transaction =
    (await flashClient
      .getTransaction({ hash })
      .catch(() => null)) ??
    (await normalClient
      .getTransaction({ hash })
      .catch(() => null));
  if (!transaction) {
    return NextResponse.json(
      { error: "GIWA RPC에서 트랜잭션을 아직 찾지 못했습니다." },
      { status: 425 },
    );
  }

  const expectedValue = BigInt(
    (intent.write_intent as { value?: string | null } | null)?.value ??
      "0",
  );
  if (intent.execution_mode === "safe") {
    // A Safe execution has from = the executing owner, to = the Safe and
    // input = execTransaction(...), so equality against the prepared call never
    // holds. What must hold is that the Safe called the approved escrow with
    // exactly our calldata, as a CALL, with no value.
    try {
      assertSafeExecutionTransaction({
        transaction,
        safeAddress: getGidanSafeAddress(),
        escrowAddress: getAddress(intent.to_address),
        expectedCalldata: intent.calldata as Hex,
      });
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Safe 실행 트랜잭션이 준비된 요청과 다릅니다.",
        },
        { status: 409 },
      );
    }
  } else if (
    !isAddressEqual(transaction.from, intent.from_address) ||
    !transaction.to ||
    !isAddressEqual(transaction.to, intent.to_address) ||
    transaction.input.toLowerCase() !== intent.calldata ||
    transaction.value !== expectedValue
  ) {
    return NextResponse.json(
      { error: "지갑이 전송한 트랜잭션이 준비된 요청과 다릅니다." },
      { status: 409 },
    );
  }

  const preconfirmed = await hasFlashblockPreconfirmation(
    hash,
    flashClient,
  );
  const now = new Date().toISOString();
  if (isReplacement) {
    const { data: replacement, error: replacementError } = await admin
      .from("chain_transactions")
      .insert({
        contract_id: intent.contract_id,
        chain_id: intent.chain_id,
        action: intent.action,
        execution_mode: intent.execution_mode,
        from_address: intent.from_address,
        to_address: intent.to_address,
        asset_type: intent.asset_type,
        token_address: intent.token_address,
        amount_atomic: intent.amount_atomic,
        token_decimals: intent.token_decimals,
        payment_id: intent.payment_id,
        agreement_id: intent.agreement_id,
        agreement_milestone_id: intent.agreement_milestone_id,
        submitted_by_user_id: intent.submitted_by_user_id,
        calldata: intent.calldata,
        expected_event_name: intent.expected_event_name,
        expected_event_args: intent.expected_event_args,
        source_record_type: intent.source_record_type,
        source_record_id: intent.source_record_id,
        verification_snapshot_id: intent.verification_snapshot_id,
        write_intent: intent.write_intent,
        assignment_payload: intent.assignment_payload,
        transaction_hash: hash.toLowerCase(),
        replacement_for_id: intent.id,
        status: preconfirmed ? "preconfirmed" : "submitted",
        submitted_at: now,
        preconfirmed_at: preconfirmed ? now : null,
      })
      .select("id")
      .single();
    if (replacementError || !replacement) {
      return NextResponse.json(
        { error: "대체 트랜잭션을 기록하지 못했습니다." },
        { status: replacementError?.code === "23505" ? 409 : 503 },
      );
    }
    await admin
      .from("chain_transactions")
      .update({
        status: "replaced",
        failure_reason: `Replaced by ${hash.toLowerCase()}`,
      })
      .eq("id", intent.id)
      .in("status", ["submitted", "preconfirmed"]);
    await updateSourceRecordIntent(
      admin,
      intent.source_record_type,
      intent.source_record_id,
      "submitted",
    );

    return NextResponse.json({
      transactionId: replacement.id,
      transactionHash: hash,
      status: preconfirmed ? "preconfirmed" : "submitted",
      explorerUrl: giwaExplorerTransactionUrl(hash, config),
      replacementForId: intent.id,
    });
  }

  const { error } = await admin
    .from("chain_transactions")
    .update({
      transaction_hash: hash.toLowerCase(),
      status: preconfirmed ? "preconfirmed" : "submitted",
      submitted_at: now,
      preconfirmed_at: preconfirmed ? now : null,
    })
    .eq("id", intent.id)
    .eq("status", "wallet_confirming")
    .is("transaction_hash", null);
  if (error) {
    return NextResponse.json(
      { error: "제출된 트랜잭션을 기록하지 못했습니다." },
      { status: error.code === "23505" ? 409 : 503 },
    );
  }
  await updateSourceRecordIntent(
    admin,
    intent.source_record_type,
    intent.source_record_id,
    "submitted",
  );

  return NextResponse.json(
    {
      transactionId: intent.id,
      transactionHash: hash,
      status: preconfirmed ? "preconfirmed" : "submitted",
      explorerUrl: giwaExplorerTransactionUrl(hash, config),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
