import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getGidanSession } from "@/packages/auth/session";
import {
  normalizeDeveloperOnboarding,
  type DeveloperOnboardingInput,
} from "@/packages/github/onboarding";
import { ensureDeveloperProfile } from "@/packages/github/sync";

export const runtime = "nodejs";

/**
 * Explicit developer onboarding. This is the only path in the application that
 * creates a `developers` row — the GitHub OAuth callback deliberately does not.
 */
export async function PUT(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 8_192) {
    return NextResponse.json(
      { error: "온보딩 요청 본문이 너무 큽니다." },
      { status: 413 },
    );
  }

  const session = await getGidanSession();

  if (!session) {
    return NextResponse.json(
      { error: "지갑 로그인이 필요합니다." },
      { status: 401 },
    );
  }

  let body: DeveloperOnboardingInput;
  try {
    body = (await request.json()) as DeveloperOnboardingInput;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  const normalized = normalizeDeveloperOnboarding(body);
  if (!normalized) {
    return NextResponse.json(
      {
        error:
          "2자 이상 80자 이하의 활동 이름과 개발자 참여 동의를 확인해 주세요.",
      },
      { status: 400 },
    );
  }

  try {
    await ensureDeveloperProfile({
      userId: session.userId,
      displayName: normalized.displayName,
      // GitHub is linked after role selection, so an avatar may not exist yet.
      avatarUrl: session.github?.avatarUrl ?? null,
    });
  } catch (error) {
    console.error(
      "Developer onboarding failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return NextResponse.json(
      { error: "개발자 프로필을 저장하지 못했습니다." },
      { status: 503 },
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: developer, error } = await admin
    .from("developers")
    .select("id, display_name")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (error || !developer) {
    console.error(
      "Developer profile readback failed:",
      error?.message ?? "not found",
    );
    return NextResponse.json(
      { error: "개발자 프로필을 확인하지 못했습니다." },
      { status: 503 },
    );
  }

  return NextResponse.json({ developer });
}
