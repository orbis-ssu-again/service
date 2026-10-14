import {
  evaluateGeminiQualitativeContribution,
  type GeminiQualitativeEvaluationResponse,
} from "./gemini-qualitative-evaluator";
import {
  GEMINI_QUALITATIVE_PROMPT_VERSION,
  QUALITATIVE_SCORE_VERSION,
  toEvaluationResultPersistencePayload,
  type EvaluationResultPersistencePayload,
  type QualitativeEvaluationInput,
  type QualitativeEvaluationPolicy,
} from "./qualitative-evaluation";

export type GeminiQualitativeServiceOptions = {
  env?: Record<string, string | undefined>;
  model?: string;
  endpointBaseUrl?: string;
  fetchImpl?: typeof fetch;
};

export type GeminiQualitativeServiceResult = GeminiQualitativeEvaluationResponse & {
  persistencePayload: EvaluationResultPersistencePayload;
};

export async function evaluateQualitativeContributionWithGemini(
  input: QualitativeEvaluationInput,
  options: GeminiQualitativeServiceOptions = {},
): Promise<GeminiQualitativeServiceResult> {
  const apiKey = getRequiredGeminiApiKey(options.env ?? process.env);
  const model = options.model ?? input.evaluationPolicy.model;
  const response = await evaluateGeminiQualitativeContribution(
    {
      ...input,
      evaluationPolicy: normalizePolicy(input.evaluationPolicy, model),
    },
    {
      apiKey,
      model,
      endpointBaseUrl: options.endpointBaseUrl,
      fetchImpl: options.fetchImpl,
    },
  );

  return {
    ...response,
    persistencePayload: toEvaluationResultPersistencePayload(
      response.result,
      response.rawResponse,
    ),
  };
}

export function getRequiredGeminiApiKey(
  env: Record<string, string | undefined>,
) {
  const apiKey = env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is required.");
  }

  return apiKey;
}

function normalizePolicy(
  policy: QualitativeEvaluationPolicy,
  model: string,
): QualitativeEvaluationPolicy {
  return {
    ...policy,
    provider: "gemini",
    model,
    promptVersion: GEMINI_QUALITATIVE_PROMPT_VERSION,
    rubricVersion: QUALITATIVE_SCORE_VERSION,
    scoreScale: "0-100",
  };
}
