import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DISPUTE_INSIGHT_PROMPT_VERSION } from "@/packages/evaluation/dispute-insight";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ disputeId: string }>;
};

export async function POST(
  _request: Request,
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
  if (
    process.env.GEMINI_DISPUTE_PROCESSING_APPROVED !== "true" ||
    process.env.GEMINI_DISPUTE_PROCESSING_TIER !== "paid_enterprise"
  ) {
    return NextResponse.json(
      {
        error:
          "민감 분쟁 자료의 유료·승인된 처리 환경이 설정되지 않았습니다. 사람 검토는 계속할 수 있습니다.",
      },
      { status: 412 },
    );
  }
  const model = process.env.GEMINI_DISPUTE_MODEL?.trim();
  if (!model) {
    return NextResponse.json(
      { error: "승인된 분쟁 처리 모델이 설정되지 않았습니다." },
      { status: 412 },
    );
  }

  const { disputeId } = await context.params;
  const admin = createSupabaseAdminClient();
  const [{ data: dispute }, { data: redactions, error: redactionError }] =
    await Promise.all([
      admin
        .from("disputes")
        .select("id")
        .eq("id", disputeId)
        // A dispute row exists before the wallet intent is signed. Queuing a
        // paid Gemini job for an unsigned intent would spend money on a case
        // that does not exist on chain.
        .eq("intent_status", "confirmed")
        .in("status", ["open", "under_review"])
        .maybeSingle(),
      admin
        .from("dispute_ai_redactions")
        .select("id, content_sha256")
        .eq("dispute_id", disputeId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);
  if (!dispute) {
    return NextResponse.json(
      { error: "검토 가능한 분쟁이 아닙니다." },
      { status: 409 },
    );
  }
  if (redactionError || !redactions?.length) {
    return NextResponse.json(
      {
        error:
          "AI 입력용으로 별도 비식별·redacted 처리한 증거가 없습니다.",
      },
      { status: 409 },
    );
  }

  const { data: job, error } = await admin
    .from("dispute_insight_jobs")
    .insert({
      dispute_id: dispute.id,
      requested_by_admin_user_id: user.id,
      model,
      prompt_version: DISPUTE_INSIGHT_PROMPT_VERSION,
      processing_tier: "paid_enterprise",
      data_classification: "sensitive_dispute",
      redacted_only: true,
      redaction_manifest: redactions.map((redaction) => ({
        id: redaction.id,
        contentSha256: redaction.content_sha256,
      })),
    })
    .select("id")
    .single();
  if (error || !job) {
    return NextResponse.json(
      {
        error:
          error?.code === "23505"
            ? "이미 처리 중인 비구속 AI 요약 작업이 있습니다."
            : "AI 요약 작업을 만들지 못했습니다.",
      },
      { status: 409 },
    );
  }
  await admin.from("case_actions").insert({
    dispute_id: dispute.id,
    actor_user_id: user.id,
    action_type: "ai_summary_requested",
    payload: {
      jobId: job.id,
      redactedOnly: true,
      processingTier: "paid_enterprise",
    },
  });

  return NextResponse.json({ jobId: job.id }, { status: 201 });
}
