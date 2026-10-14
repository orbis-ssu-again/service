import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isAuthorizedWorkerRequest } from "@/packages/auth/worker-token";
import {
  createSupabaseEvaluationJobRepository,
  processNextQueuedEvaluationJob,
  type SupabaseEvaluationClient,
} from "@/services/evaluation-worker/evaluation-job-runner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// Each pass claims a single job, so a once-per-tick invocation would drain the
// queue at one evaluation per tick and fall behind whenever several milestones
// are confirmed together. Draining a bounded batch keeps a single scheduled
// invocation useful while still returning well inside maxDuration.
const MAX_JOBS_PER_INVOCATION = 5;

async function processBatch() {
  const repository = createSupabaseEvaluationJobRepository(
    createSupabaseAdminClient() as unknown as SupabaseEvaluationClient,
  );
  const results = [];

  for (let attempt = 0; attempt < MAX_JOBS_PER_INVOCATION; attempt += 1) {
    const result = await processNextQueuedEvaluationJob(repository);
    if (result.status === "idle") {
      break;
    }

    results.push(result);
  }

  return {
    processed: results.length,
    // A full batch means the queue may still hold work for the next tick.
    drained: results.length < MAX_JOBS_PER_INVOCATION,
    results,
  };
}

/** Manual operator invocation with EVALUATION_WORKER_TOKEN. */
export async function POST(request: Request) {
  if (!isAuthorizedWorkerRequest(request, "EVALUATION_WORKER_TOKEN")) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const repository = createSupabaseEvaluationJobRepository(
      createSupabaseAdminClient() as unknown as SupabaseEvaluationClient,
    );

    return Response.json(await processNextQueuedEvaluationJob(repository));
  } catch {
    return Response.json({ error: "evaluation_job_failed" }, { status: 500 });
  }
}

/** Scheduled invocation. Vercel Cron only issues GET requests. */
export async function GET(request: Request) {
  if (!isAuthorizedWorkerRequest(request, "EVALUATION_WORKER_TOKEN")) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    return Response.json(await processBatch(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "evaluation_job_failed" }, { status: 500 });
  }
}
