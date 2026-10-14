import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DISPUTE_INSIGHT_PROMPT_VERSION,
  type DisputeAiRedaction,
  type DisputeInsightResult,
} from "../../packages/evaluation/dispute-insight";
import { summarizeRedactedDisputeEvidence } from "../../packages/evaluation/gemini-dispute-insight";

export type DisputeInsightJobRecord = {
  id: string;
  dispute_id: string;
  model: string;
  prompt_version: string;
  processing_tier: string;
  data_classification: string;
  redacted_only: boolean;
  redaction_manifest: unknown;
};

export type DisputeRedactionManifestItem = {
  id: string;
  contentSha256: string;
};

export type DisputeInsightJobRepository = {
  claimNextQueuedJob(): Promise<DisputeInsightJobRecord | null>;
  loadRedactions(
    disputeId: string,
    manifest: DisputeRedactionManifestItem[],
  ): Promise<DisputeAiRedaction[]>;
  markJobSucceeded(
    jobId: string,
    payload: DisputeInsightResult & {
      rawResponse: Record<string, unknown>;
    },
  ): Promise<void>;
  markJobFailed(jobId: string, message: string): Promise<void>;
};

export type DisputeInsightWorkerOptions = {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
};

export type DisputeInsightWorkerResult =
  | { status: "idle" }
  | { status: "succeeded"; jobId: string; disputeId: string }
  | {
      status: "failed";
      jobId: string;
      disputeId: string;
      message: string;
    };

type DisputeRedactionRow = {
  id: string;
  title: string;
  evidence_type: DisputeAiRedaction["evidenceType"];
  redacted_text: string;
  content_sha256: string;
};

export function createSupabaseDisputeInsightJobRepository(
  supabase: SupabaseClient,
): DisputeInsightJobRepository {
  return {
    async claimNextQueuedJob() {
      const { data, error } = await supabase.rpc(
        "claim_dispute_insight_job",
      );
      if (error) throw new Error(error.message);
      return (
        (data as DisputeInsightJobRecord[] | null)?.[0] ?? null
      );
    },

    async loadRedactions(disputeId, manifest) {
      const { data, error } = await supabase
        .from("dispute_ai_redactions")
        .select(
          "id, title, evidence_type, redacted_text, content_sha256",
        )
        .eq("dispute_id", disputeId)
        .in(
          "id",
          manifest.map((item) => item.id),
        );
      if (error) throw new Error(error.message);

      const rowsById = new Map(
        ((data ?? []) as DisputeRedactionRow[]).map((row) => [
          row.id,
          row,
        ]),
      );
      return manifest.map((manifestItem) => {
        const row = rowsById.get(manifestItem.id);
        if (
          !row ||
          row.content_sha256 !== manifestItem.contentSha256
        ) {
          throw new Error(
            "Dispute redaction manifest no longer matches its evidence.",
          );
        }
        return {
          id: row.id,
          title: row.title,
          evidenceType: row.evidence_type,
          redactedText: row.redacted_text,
          contentSha256: row.content_sha256,
        };
      });
    },

    async markJobSucceeded(jobId, payload) {
      const { data, error } = await supabase.rpc(
        "complete_dispute_insight_job",
        {
          requested_job_id: jobId,
          result_payload: payload,
        },
      );
      if (error) throw new Error(error.message);
      if (!data) {
        throw new Error("Dispute insight job was no longer running.");
      }
    },

    async markJobFailed(jobId, message) {
      const { data, error } = await supabase.rpc(
        "fail_dispute_insight_job",
        {
          requested_job_id: jobId,
          requested_error_message: message,
        },
      );
      if (error) throw new Error(error.message);
      if (!data) {
        throw new Error("Dispute insight job was no longer running.");
      }
    },
  };
}

export async function processNextDisputeInsightJob(
  repository: DisputeInsightJobRepository,
  options: DisputeInsightWorkerOptions = {},
): Promise<DisputeInsightWorkerResult> {
  const config = getDisputeInsightProcessingConfig(
    options.env ?? process.env,
  );
  const job = await repository.claimNextQueuedJob();
  if (!job) return { status: "idle" };

  try {
    const manifest = assertRunnableJob(job, config.model);
    const redactions = await repository.loadRedactions(
      job.dispute_id,
      manifest,
    );
    const response = await summarizeRedactedDisputeEvidence(
      redactions,
      {
        apiKey: config.apiKey,
        model: config.model,
        endpointBaseUrl: config.endpointBaseUrl,
        fetchImpl: options.fetchImpl,
      },
    );
    await repository.markJobSucceeded(job.id, {
      ...response.result,
      rawResponse: {
        normalizedResult: response.result,
        providerResponse: response.rawResponse,
      },
    });
    return {
      status: "succeeded",
      jobId: job.id,
      disputeId: job.dispute_id,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Dispute insight job failed.";
    await repository.markJobFailed(job.id, message);
    return {
      status: "failed",
      jobId: job.id,
      disputeId: job.dispute_id,
      message,
    };
  }
}

export function getDisputeInsightProcessingConfig(
  env: Record<string, string | undefined>,
) {
  if (env.GEMINI_DISPUTE_PROCESSING_APPROVED !== "true") {
    throw new Error(
      "Sensitive dispute model processing is not approved.",
    );
  }
  if (env.GEMINI_DISPUTE_PROCESSING_TIER !== "paid_enterprise") {
    throw new Error(
      "Sensitive dispute processing requires paid_enterprise.",
    );
  }
  const apiKey = env.GEMINI_DISPUTE_API_KEY?.trim();
  const model = env.GEMINI_DISPUTE_MODEL?.trim();
  if (!apiKey || !model) {
    throw new Error(
      "Approved dispute Gemini API key and model are required.",
    );
  }
  return {
    apiKey,
    model,
    endpointBaseUrl:
      env.GEMINI_DISPUTE_ENDPOINT_BASE_URL?.trim() || undefined,
  };
}

function assertRunnableJob(
  job: DisputeInsightJobRecord,
  configuredModel: string,
) {
  if (
    job.prompt_version !== DISPUTE_INSIGHT_PROMPT_VERSION ||
    job.processing_tier !== "paid_enterprise" ||
    job.data_classification !== "sensitive_dispute" ||
    job.redacted_only !== true
  ) {
    throw new Error("Dispute insight job violates its safety policy.");
  }
  if (job.model !== configuredModel) {
    throw new Error(
      "Dispute insight job model does not match the approved model.",
    );
  }
  return parseRedactionManifest(job.redaction_manifest);
}

function parseRedactionManifest(
  value: unknown,
): DisputeRedactionManifestItem[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 100
  ) {
    throw new Error("Dispute insight has no valid redaction manifest.");
  }
  const manifest = value.map((item) => {
    if (
      typeof item !== "object" ||
      item === null ||
      Object.keys(item).length !== 2 ||
      !("id" in item) ||
      !("contentSha256" in item) ||
      typeof item.id !== "string" ||
      typeof item.contentSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(item.contentSha256)
    ) {
      throw new Error("Dispute insight redaction manifest is invalid.");
    }
    return {
      id: item.id,
      contentSha256: item.contentSha256,
    };
  });
  if (new Set(manifest.map((item) => item.id)).size !== manifest.length) {
    throw new Error("Dispute insight redaction manifest has duplicates.");
  }
  return manifest;
}
