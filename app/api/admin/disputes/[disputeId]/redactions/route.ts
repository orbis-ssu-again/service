import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const EVIDENCE_TYPES = new Set([
  "statement",
  "github",
  "document",
  "timeline",
  "other",
]);

type RouteContext = {
  params: Promise<{ disputeId: string }>;
};

type RedactionBody = {
  sourceEvidenceId?: unknown;
  evidenceType?: unknown;
  title?: unknown;
  redactedText?: unknown;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  if (Number(request.headers.get("content-length") ?? 0) > 32_768) {
    return NextResponse.json(
      { error: "비식별 증거 요청 본문이 너무 큽니다." },
      { status: 413 },
    );
  }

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

  let body: RedactionBody;
  try {
    body = (await request.json()) as RedactionBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  const title = normalizedText(body.title, 200);
  const redactedText = normalizedText(body.redactedText, 20_000);
  const evidenceType =
    typeof body.evidenceType === "string"
      ? body.evidenceType
      : "";
  const sourceEvidenceId =
    typeof body.sourceEvidenceId === "string" &&
    body.sourceEvidenceId.length > 0
      ? body.sourceEvidenceId
      : null;
  if (
    !title ||
    !redactedText ||
    !EVIDENCE_TYPES.has(evidenceType)
  ) {
    return NextResponse.json(
      {
        error:
          "제목, 증거 유형과 20,000자 이하의 비식별 텍스트가 필요합니다.",
      },
      { status: 400 },
    );
  }

  const { disputeId } = await context.params;
  const admin = createSupabaseAdminClient();
  const { data: dispute } = await admin
    .from("disputes")
    .select("id")
    .eq("id", disputeId)
    // Redactions are the input set for the AI insight job, so they must not be
    // preparable for a dispute whose wallet intent was never confirmed.
    .eq("intent_status", "confirmed")
    .in("status", ["open", "under_review"])
    .maybeSingle();
  if (!dispute) {
    return NextResponse.json(
      { error: "검토 가능한 분쟁이 아닙니다." },
      { status: 409 },
    );
  }

  if (sourceEvidenceId) {
    const { data: sourceEvidence } = await admin
      .from("dispute_evidence")
      .select("id")
      .eq("id", sourceEvidenceId)
      .eq("dispute_id", disputeId)
      .maybeSingle();
    if (!sourceEvidence) {
      return NextResponse.json(
        { error: "해당 분쟁의 원본 증거를 찾지 못했습니다." },
        { status: 400 },
      );
    }
  }

  const contentSha256 = createHash("sha256")
    .update(redactedText, "utf8")
    .digest("hex");
  const { data: redaction, error } = await admin
    .from("dispute_ai_redactions")
    .insert({
      dispute_id: disputeId,
      source_evidence_id: sourceEvidenceId,
      prepared_by_admin_user_id: user.id,
      title,
      evidence_type: evidenceType,
      redacted_text: redactedText,
      content_sha256: contentSha256,
    })
    .select("id")
    .single();
  if (error || !redaction) {
    return NextResponse.json(
      {
        error:
          error?.code === "23505"
            ? "동일한 비식별 증거가 이미 등록되어 있습니다."
            : "비식별 증거를 저장하지 못했습니다.",
      },
      { status: error?.code === "23505" ? 409 : 503 },
    );
  }

  const { error: timelineError } = await admin
    .from("case_actions")
    .insert({
      dispute_id: disputeId,
      actor_user_id: user.id,
      action_type: "comment_added",
      body: "관리자가 AI 검토용 비식별 증거 사본을 준비했습니다.",
      payload: {
        redactionId: redaction.id,
        contentSha256,
        sourceEvidenceId,
      },
    });
  if (timelineError) {
    await admin
      .from("dispute_ai_redactions")
      .delete()
      .eq("id", redaction.id);
    return NextResponse.json(
      { error: "비식별 증거 감사 기록을 저장하지 못했습니다." },
      { status: 503 },
    );
  }

  return NextResponse.json(
    {
      redactionId: redaction.id,
      contentSha256,
      prepared: true,
    },
    {
      status: 201,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

function normalizedText(value: unknown, maximum: number) {
  if (typeof value !== "string") return null;
  const normalized = value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .trim();
  return normalized.length >= 1 && normalized.length <= maximum
    ? normalized
    : null;
}
