import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isAuthorizedWorkerRequest } from "@/packages/auth/worker-token";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
} from "@/packages/blockchain/config";
import { runGiwaIndexer } from "@/packages/blockchain/indexer-service";

export const runtime = "nodejs";
export const maxDuration = 60;

async function runIndexer() {
  const baseConfig = getGiwaRuntimeConfig();
  const indexerRpc = process.env.INDEXER_RPC_URL?.trim();
  const config = indexerRpc
    ? { ...baseConfig, rpcUrl: indexerRpc }
    : baseConfig;

  return runGiwaIndexer({
    admin: createSupabaseAdminClient(),
    client: createGiwaPublicClient(config),
    config,
  });
}

function indexerResponse(result: Awaited<ReturnType<typeof runIndexer>>) {
  return NextResponse.json(result, {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

function failureResponse(error: unknown) {
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "GIWA indexer 실행에 실패했습니다.",
    },
    { status: 503 },
  );
}

function unauthorizedResponse() {
  return NextResponse.json(
    { error: "Indexer 인증에 실패했습니다." },
    { status: 401 },
  );
}

/** Manual operator invocation with INDEXER_WORKER_TOKEN. */
export async function POST(request: NextRequest) {
  if (!isAuthorizedWorkerRequest(request, "INDEXER_WORKER_TOKEN")) {
    return unauthorizedResponse();
  }

  try {
    return indexerResponse(await runIndexer());
  } catch (error) {
    return failureResponse(error);
  }
}

/**
 * Scheduled invocation. Vercel Cron only issues GET requests.
 *
 * Without a scheduler nothing marks MilestoneSubmitted as confirmed, so every
 * downstream projection — Open RFP assignment, dispute resolution, and the
 * after-confirmation evaluation queue — stalls indefinitely.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedWorkerRequest(request, "INDEXER_WORKER_TOKEN")) {
    return unauthorizedResponse();
  }

  try {
    return indexerResponse(await runIndexer());
  } catch (error) {
    return failureResponse(error);
  }
}
