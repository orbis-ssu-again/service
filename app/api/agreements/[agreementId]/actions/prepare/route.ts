import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
} from "@/packages/blockchain/config";
import {
  isAgreementAction,
  prepareAndStoreAgreementAction,
} from "@/packages/blockchain/agreement-action-service";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ agreementId: string }>;
};

type PrepareBody = {
  action?: unknown;
  milestoneIndex?: unknown;
  sourceRecordId?: unknown;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  if (Number(request.headers.get("content-length") ?? 0) > 4096) {
    return NextResponse.json(
      { error: "요청 본문이 너무 큽니다." },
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

  let body: PrepareBody;
  try {
    body = (await request.json()) as PrepareBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  if (
    !isAgreementAction(body.action) ||
    (body.milestoneIndex !== undefined &&
      (!Number.isSafeInteger(body.milestoneIndex) ||
        Number(body.milestoneIndex) < 0 ||
        Number(body.milestoneIndex) > 4)) ||
    (body.sourceRecordId !== undefined &&
      typeof body.sourceRecordId !== "string")
  ) {
    return NextResponse.json(
      { error: "지원하지 않는 계약 동작입니다." },
      { status: 400 },
    );
  }

  const { agreementId } = await context.params;
  try {
    const config = getGiwaRuntimeConfig();
    const prepared = await prepareAndStoreAgreementAction({
      admin: createSupabaseAdminClient(),
      client: createGiwaPublicClient(config),
      userId: user.id,
      agreementId,
      request: {
        action: body.action,
        milestoneIndex:
          body.milestoneIndex === undefined
            ? undefined
            : Number(body.milestoneIndex),
        sourceRecordId: body.sourceRecordId as string | undefined,
      },
      config,
    });

    return NextResponse.json(prepared, {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "트랜잭션을 준비하지 못했습니다.",
      },
      { status: 409 },
    );
  }
}
