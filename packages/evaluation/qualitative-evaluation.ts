import type { QuantitativeScoreResult } from "./quantitative-score";

export const QUALITATIVE_SCORE_VERSION = "qualitative-v1";
export const GEMINI_QUALITATIVE_PROMPT_VERSION = "gemini-qualitative-v1";

// These actions are model recommendations only. Product approval remains a separate workflow.
export type QualitativeRecommendedAction =
  | "approve"
  | "request_changes"
  | "needs_manual_review"
  | "reject";

export type QualitativeConfidence = "low" | "medium" | "high";

export type SponsorFacingState =
  | "ready_for_approval"
  | "changes_requested"
  | "manual_review_needed"
  | "not_approved";

// Keep repository references immutable enough to reproduce the reviewed state.
export type QualitativeRepositoryReference = {
  fullName: string;
  url: string;
  defaultBranch: string;
  commitSha: string;
};

// Evidence arrays should contain stable IDs, URLs, or compact summaries prepared by the worker.
export type QualitativeGitHubEvidence = {
  pullRequests?: string[];
  issues?: string[];
  commits?: string[];
  reviews?: string[];
  changedFiles?: string[];
  testEvidence?: string[];
  documentationEvidence?: string[];
  changeSummary?: {
    additions: number;
    deletions: number;
    filesChanged: number;
  };
  collectedAt: string;
};

// Milestone context is optional because public profile evaluation can run without a private offer.
export type QualitativeMilestoneContext = {
  milestoneId?: string;
  title: string;
  requirements: string[];
  acceptanceCriteria: string[];
  deadline?: string;
  sponsorNotes?: string;
};

// Versioned policy fields make old Gemini results auditable after prompts or rubrics change.
export type QualitativeEvaluationPolicy = {
  provider: "gemini";
  model: string;
  promptVersion: typeof GEMINI_QUALITATIVE_PROMPT_VERSION;
  rubricVersion: typeof QUALITATIVE_SCORE_VERSION;
  locale: "ko-KR" | "en-US";
  scoreScale: "0-100";
};

// This is the full input shape expected by the Gemini adapter, after DB and GitHub evidence are assembled.
export type QualitativeEvaluationInput = {
  submissionId: string;
  developerId: string;
  repository: QualitativeRepositoryReference;
  githubEvidence: QualitativeGitHubEvidence;
  evaluationPolicy: QualitativeEvaluationPolicy;
  quantitativeResult?: QuantitativeScoreResult;
  milestoneContext?: QualitativeMilestoneContext;
};

// Findings must point back to evidence so AI summaries stay reviewable.
export type QualitativeFinding = {
  title: string;
  description: string;
  evidenceIds: string[];
};

export type QualitativeEvidenceSummary = {
  pullRequests: string[];
  issues: string[];
  commits: string[];
  files: string[];
};

// Normalized Gemini result; persistence layers may map a subset into database columns.
export type QualitativeScoreResult = {
  version: typeof QUALITATIVE_SCORE_VERSION;
  promptVersion: typeof GEMINI_QUALITATIVE_PROMPT_VERSION;
  provider: "gemini";
  model: string;
  overallScore: number;
  // Quality dimensions are independent signals; final product weighting is not fixed yet.
  codeQualityScore: number;
  completenessScore: number;
  documentationScore: number;
  testingScore: number;
  impactScore: number;
  collaborationScore: number;
  activityReliabilityScore: number;
  summary: string;
  strengths: QualitativeFinding[];
  risks: QualitativeFinding[];
  evidenceSummary: QualitativeEvidenceSummary;
  recommendedAction: QualitativeRecommendedAction;
  sponsorFacingState: SponsorFacingState;
  confidence: QualitativeConfidence;
};

export type EvaluationResultPersistencePayload = {
  overall_score: number;
  code_quality_score: number;
  completeness_score: number;
  documentation_score: number;
  testing_score: number;
  activity_reliability_score: number;
  summary: string;
  strengths: QualitativeFinding[];
  risks: QualitativeFinding[];
  evidence_summary: QualitativeEvidenceSummary;
  raw_response: Record<string, unknown>;
};

// Rubric maintenance:
// - Keep this coarse 0-100 scale stable while collecting real review data.
// - Do not add final quantitative/qualitative composition weights here.
// - If the scoring scale changes, bump QUALITATIVE_SCORE_VERSION and update tests.
export const QUALITATIVE_SCORE_RUBRIC = {
  excellent: "90-100: strong evidence, complete execution, low review risk",
  good: "75-89: acceptable quality with minor issues",
  review: "60-74: partially acceptable, sponsor or maintainer review recommended",
  changes: "40-59: important gaps, changes should be requested",
  insufficient: "0-39: insufficient evidence, incomplete work, or high risk",
} as const;

// Gemini structured output schema.
// Keep this aligned with QualitativeScoreResult, isQualitativeScoreResult, and
// tests/evaluation.test.ts. Additive fields can be preserved in raw_response
// before they become first-class database columns.
export const QUALITATIVE_SCORE_RESULT_SCHEMA = {
  type: "object",
  properties: {
    version: { type: "string", enum: [QUALITATIVE_SCORE_VERSION] },
    promptVersion: { type: "string", enum: [GEMINI_QUALITATIVE_PROMPT_VERSION] },
    provider: { type: "string", enum: ["gemini"] },
    model: { type: "string" },
    overallScore: { type: "number", minimum: 0, maximum: 100 },
    codeQualityScore: { type: "number", minimum: 0, maximum: 100 },
    completenessScore: { type: "number", minimum: 0, maximum: 100 },
    documentationScore: { type: "number", minimum: 0, maximum: 100 },
    testingScore: { type: "number", minimum: 0, maximum: 100 },
    impactScore: { type: "number", minimum: 0, maximum: 100 },
    collaborationScore: { type: "number", minimum: 0, maximum: 100 },
    activityReliabilityScore: { type: "number", minimum: 0, maximum: 100 },
    summary: { type: "string" },
    strengths: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          evidenceIds: { type: "array", items: { type: "string" } },
        },
        required: ["title", "description", "evidenceIds"],
      },
    },
    risks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          evidenceIds: { type: "array", items: { type: "string" } },
        },
        required: ["title", "description", "evidenceIds"],
      },
    },
    evidenceSummary: {
      type: "object",
      properties: {
        pullRequests: { type: "array", items: { type: "string" } },
        issues: { type: "array", items: { type: "string" } },
        commits: { type: "array", items: { type: "string" } },
        files: { type: "array", items: { type: "string" } },
      },
      required: ["pullRequests", "issues", "commits", "files"],
    },
    recommendedAction: {
      type: "string",
      enum: ["approve", "request_changes", "needs_manual_review", "reject"],
    },
    sponsorFacingState: {
      type: "string",
      enum: [
        "ready_for_approval",
        "changes_requested",
        "manual_review_needed",
        "not_approved",
      ],
    },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
  },
  required: [
    "version",
    "promptVersion",
    "provider",
    "model",
    "overallScore",
    "codeQualityScore",
    "completenessScore",
    "documentationScore",
    "testingScore",
    "impactScore",
    "collaborationScore",
    "activityReliabilityScore",
    "summary",
    "strengths",
    "risks",
    "evidenceSummary",
    "recommendedAction",
    "sponsorFacingState",
    "confidence",
  ],
} as const;

// Structured output still needs application-side validation before storage or sponsor display.
export function isQualitativeScoreResult(
  value: unknown,
): value is QualitativeScoreResult {
  if (!isRecord(value)) {
    return false;
  }

  return (
    value.version === QUALITATIVE_SCORE_VERSION &&
    value.promptVersion === GEMINI_QUALITATIVE_PROMPT_VERSION &&
    value.provider === "gemini" &&
    isBoundedString(value.model, 1, 120) &&
    isScore(value.overallScore) &&
    isScore(value.codeQualityScore) &&
    isScore(value.completenessScore) &&
    isScore(value.documentationScore) &&
    isScore(value.testingScore) &&
    isScore(value.impactScore) &&
    isScore(value.collaborationScore) &&
    isScore(value.activityReliabilityScore) &&
    isBoundedString(value.summary, 1, 4000) &&
    Array.isArray(value.strengths) &&
    value.strengths.length <= 20 &&
    value.strengths.every(isQualitativeFinding) &&
    Array.isArray(value.risks) &&
    value.risks.length <= 20 &&
    value.risks.every(isQualitativeFinding) &&
    isEvidenceSummary(value.evidenceSummary) &&
    isRecommendedAction(value.recommendedAction) &&
    isSponsorFacingState(value.sponsorFacingState) &&
    isConfidence(value.confidence)
  );
}

// Maps the normalized Gemini result to the current evaluation_results table columns.
// DB mapping policy:
// - Direct columns mirror the existing Supabase evaluation_results schema.
// - Extra normalized fields stay in raw_response until a reviewed migration adds
//   first-class columns.
// - sponsorFacingState is not a persisted approval state.
export function toEvaluationResultPersistencePayload(
  result: QualitativeScoreResult,
  rawResponse: unknown = result,
): EvaluationResultPersistencePayload {
  return {
    overall_score: result.overallScore,
    code_quality_score: result.codeQualityScore,
    completeness_score: result.completenessScore,
    documentation_score: result.documentationScore,
    testing_score: result.testingScore,
    activity_reliability_score: result.activityReliabilityScore,
    summary: result.summary,
    strengths: result.strengths,
    risks: result.risks,
    evidence_summary: result.evidenceSummary,
    raw_response: {
      // TODO: 추후 정규화 필드 활용 범위 확정 시, 정식 컬럼 분리 여부를 검토할 것.
      normalizedResult: result,
      providerResponse: isRecord(rawResponse) ? rawResponse : { value: rawResponse },
    },
  };
}

function isQualitativeFinding(value: unknown): value is QualitativeFinding {
  return (
    isRecord(value) &&
    isBoundedString(value.title, 1, 200) &&
    isBoundedString(value.description, 1, 4000) &&
    Array.isArray(value.evidenceIds) &&
    value.evidenceIds.length <= 50 &&
    value.evidenceIds.every((item) => isBoundedString(item, 1, 1000))
  );
}

function isEvidenceSummary(value: unknown): value is QualitativeEvidenceSummary {
  return (
    isRecord(value) &&
    isBoundedStringArray(value.pullRequests, 100) &&
    isBoundedStringArray(value.issues, 100) &&
    isBoundedStringArray(value.commits, 100) &&
    isBoundedStringArray(value.files, 500)
  );
}

function isRecommendedAction(
  value: unknown,
): value is QualitativeRecommendedAction {
  return (
    value === "approve" ||
    value === "request_changes" ||
    value === "needs_manual_review" ||
    value === "reject"
  );
}

function isSponsorFacingState(value: unknown): value is SponsorFacingState {
  return (
    value === "ready_for_approval" ||
    value === "changes_requested" ||
    value === "manual_review_needed" ||
    value === "not_approved"
  );
}

function isConfidence(value: unknown): value is QualitativeConfidence {
  return value === "low" || value === "medium" || value === "high";
}

function isBoundedString(
  value: unknown,
  minimum: number,
  maximum: number,
): value is string {
  return (
    typeof value === "string" &&
    value.length >= minimum &&
    value.length <= maximum
  );
}

function isBoundedStringArray(value: unknown, maximum: number) {
  return (
    Array.isArray(value) &&
    value.length <= maximum &&
    value.every((item) => isBoundedString(item, 1, 1000))
  );
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 100;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
