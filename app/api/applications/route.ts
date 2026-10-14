import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

type ApplicationBody = {
  challengeQuestId?: unknown;
  proposal?: unknown;
  schedule?: unknown;
};

export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 16_000) {
    return NextResponse.json(
      { error: "지원서 본문이 너무 큽니다." },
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
  let body: ApplicationBody;
  try {
    body = (await request.json()) as ApplicationBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  try {
    const challengeQuestId = identifier(
      body.challengeQuestId,
      "Open RFP",
    );
    const proposal = text(body.proposal, 20, 10_000, "제안");
    const schedule = text(body.schedule, 1, 4_000, "진행 일정");
    const admin = createSupabaseAdminClient();
    const { data: agreement } = await admin
      .from("agreements")
      .select("id, state, selection_deadline_at")
      .eq("source_type", "open_rfp")
      .eq("challenge_quest_id", challengeQuestId)
      .eq("state", "funded_unassigned")
      .maybeSingle();
    if (
      !agreement ||
      new Date(agreement.selection_deadline_at).getTime() <= Date.now()
    ) {
      throw new Error("지금은 지원할 수 없는 모집입니다.");
    }
    const { data: developer } = await admin
      .from("developers")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (!developer) {
      throw new Error("개발자 프로필이 필요합니다.");
    }
    const [{ data: eligibility }, { data: wallet }] = await Promise.all([
      admin
        .from("developer_eligibility")
        .select("id")
        .eq("developer_id", developer.id)
        .eq("status", "verified")
        .gt("eligible_until", new Date().toISOString())
        .order("verified_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("wallets")
        .select("id")
        .eq("user_id", user.id)
        .eq("is_primary", true)
        .not("verified_at", "is", null)
        .maybeSingle(),
    ]);
    if (!eligibility || !wallet) {
      throw new Error("현재 대학생 자격과 SIWE 지갑 확인이 필요합니다.");
    }

    const { data, error } = await admin
      .from("quest_applications")
      .insert({
        challenge_quest_id: challengeQuestId,
        developer_id: developer.id,
        eligibility_snapshot_id: eligibility.id,
        developer_wallet_id: wallet.id,
        proposal,
        schedule,
        status: "submitted",
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new Error(
        error?.code === "23505"
          ? "이미 이 모집에 지원했습니다."
          : "지원서를 저장하지 못했습니다.",
      );
    }
    return NextResponse.json({ applicationId: data.id }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "지원서를 제출하지 못했습니다.",
      },
      { status: 409 },
    );
  }
}

function identifier(value: unknown, label: string) {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) {
    throw new Error(`${label} 식별자가 올바르지 않습니다.`);
  }
  return value;
}

function text(
  value: unknown,
  minimum: number,
  maximum: number,
  label: string,
) {
  if (typeof value !== "string") {
    throw new Error(`${label}이 필요합니다.`);
  }
  const normalized = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (
    normalized.length < minimum ||
    normalized.length > maximum
  ) {
    throw new Error(`${label}의 길이가 올바르지 않습니다.`);
  }
  return normalized;
}
