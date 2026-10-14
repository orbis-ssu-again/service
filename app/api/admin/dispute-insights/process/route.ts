import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  createSupabaseDisputeInsightJobRepository,
  processNextDisputeInsightJob,
} from "@/services/dispute-insight-worker/dispute-insight-job-runner";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const configuredToken =
    process.env.DISPUTE_INSIGHT_WORKER_TOKEN?.trim();
  const providedToken = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  if (
    !configuredToken ||
    !providedToken ||
    !tokensMatch(configuredToken, providedToken)
  ) {
    return NextResponse.json(
      { error: "분쟁 인사이트 worker 인증에 실패했습니다." },
      { status: 401 },
    );
  }

  try {
    const repository = createSupabaseDisputeInsightJobRepository(
      createSupabaseAdminClient(),
    );
    return NextResponse.json(
      await processNextDisputeInsightJob(repository),
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "분쟁 인사이트 worker 실행에 실패했습니다.",
      },
      { status: 503 },
    );
  }
}

function tokensMatch(expected: string, received: string) {
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  return (
    expectedBytes.length === receivedBytes.length &&
    timingSafeEqual(expectedBytes, receivedBytes)
  );
}
