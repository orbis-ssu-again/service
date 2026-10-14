import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { DEMO_MODE } from "@/packages/demo/config";
import { isDemoAction, settleDemoAction } from "@/packages/demo/settle";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ agreementId: string }>;
};

/**
 * Advances an agreement one escrow step without a wallet signature.
 *
 * Only reachable in demo mode, and only by a party to the agreement — the
 * authorization check below goes through the RLS client, so
 * private.is_agreement_party decides, exactly as it does for the real actions.
 * The bypass is the signature, not the permission.
 */
export async function POST(request: NextRequest, context: RouteContext) {
  if (!DEMO_MODE) {
    return NextResponse.json(
      { error: "데모 모드에서만 사용할 수 있습니다." },
      { status: 404 },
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

  let body: { action?: unknown; milestoneIndex?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }
  if (!isDemoAction(body.action)) {
    return NextResponse.json(
      { error: "지원하지 않는 동작입니다." },
      { status: 400 },
    );
  }

  const { agreementId } = await context.params;

  // RLS-scoped: only a party to this agreement can read it, so this is the
  // authorization gate rather than a convenience lookup.
  const { data: authorized } = await supabase
    .from("agreements")
    .select("id")
    .eq("id", agreementId)
    .maybeSingle();
  if (!authorized) {
    return NextResponse.json(
      { error: "계약을 찾지 못했습니다." },
      { status: 404 },
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: agreement } = await admin
    .from("agreements")
    .select("id, developer_id, developer_wallet_id")
    .eq("id", agreementId)
    .maybeSingle();

  let developerAddress: string | undefined;
  if (agreement?.developer_wallet_id) {
    const { data: wallet } = await admin
      .from("wallets")
      .select("address")
      .eq("id", agreement.developer_wallet_id)
      .maybeSingle();
    developerAddress = wallet?.address ?? undefined;
  }

  try {
    const result = await settleDemoAction({
      admin,
      agreementId,
      action: body.action,
      milestoneIndex:
        typeof body.milestoneIndex === "number"
          ? body.milestoneIndex
          : undefined,
      developerAddress,
      userId: user.id,
    });
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[demo-advance] failed", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "데모 단계를 진행하지 못했습니다.",
      },
      { status: 409 },
    );
  }
}
