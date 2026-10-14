import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ transactionId: string }>;
};

// Source records that carry their own intent lifecycle. quest_application is
// deliberately absent: an application is not created by the wallet flow and must
// survive a declined signature untouched.
const INTENT_TABLES = {
  milestone_submission: "milestone_submissions",
  revision_request: "revision_requests",
  dispute: "disputes",
} as const;

/**
 * Release a wallet intent the user never signed.
 *
 * Without this, declining the wallet popup leaves chain_transactions at
 * 'wallet_confirming' forever. For assign_developer that is fatal: the partial
 * unique index chain_transactions_one_wallet_assignment_intent_idx allows a
 * single pending intent per agreement, so the sponsor can never select anybody
 * else. For evidence actions the abandoned source record keeps occupying its
 * milestone slot.
 *
 * Only 'wallet_confirming' rows may be cancelled. Once a hash exists the
 * transaction is the chain's business, not ours -- /submitted and /confirm own
 * it from there.
 */
export async function POST(_request: Request, context: RouteContext) {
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

  const { transactionId } = await context.params;
  const admin = createSupabaseAdminClient();
  const { data: intent } = await admin
    .from("chain_transactions")
    .select("id, status, source_record_type, source_record_id")
    .eq("id", transactionId)
    .eq("submitted_by_user_id", user.id)
    .maybeSingle();
  if (!intent) {
    return NextResponse.json(
      { error: "지갑 요청을 찾지 못했습니다." },
      { status: 404 },
    );
  }
  if (intent.status !== "wallet_confirming") {
    return NextResponse.json(
      {
        error:
          "이미 전송된 트랜잭션은 취소할 수 없습니다. 확정 결과를 기다려 주세요.",
      },
      { status: 409 },
    );
  }

  const { data: cancelled, error } = await admin
    .from("chain_transactions")
    .update({
      status: "cancelled",
      failure_reason: "Wallet signature was declined by the user",
      failed_at: new Date().toISOString(),
    })
    .eq("id", intent.id)
    // Re-checked in the UPDATE so a signature landing between the read above and
    // this write is never overwritten.
    .eq("status", "wallet_confirming")
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("[chain-cancel] failed to cancel the wallet intent", error);
    return NextResponse.json(
      { error: "지갑 요청을 취소하지 못했습니다." },
      { status: 500 },
    );
  }
  if (!cancelled) {
    return NextResponse.json(
      {
        error:
          "이미 전송된 트랜잭션은 취소할 수 없습니다. 확정 결과를 기다려 주세요.",
      },
      { status: 409 },
    );
  }

  const intentTable =
    intent.source_record_type &&
    intent.source_record_type in INTENT_TABLES
      ? INTENT_TABLES[intent.source_record_type as keyof typeof INTENT_TABLES]
      : null;
  if (intentTable && intent.source_record_id) {
    const { error: sourceError } = await admin
      .from(intentTable)
      .update({ intent_status: "cancelled" })
      .eq("id", intent.source_record_id)
      .in("intent_status", ["draft", "prepared"]);
    if (sourceError) {
      console.error(
        "[chain-cancel] failed to release the source record intent",
        sourceError,
      );
    }
  }

  return NextResponse.json(
    { status: "cancelled" },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
