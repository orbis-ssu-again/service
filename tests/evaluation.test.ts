import assert from "node:assert/strict";
import test from "node:test";

import {
  GEMINI_QUALITATIVE_PROMPT_VERSION,
  QUALITATIVE_SCORE_VERSION,
  type QualitativeEvaluationInput,
  type QualitativeScoreResult,
  isQualitativeScoreResult,
  toEvaluationResultPersistencePayload,
} from "../packages/evaluation/qualitative-evaluation";
import { evaluateGeminiQualitativeContribution } from "../packages/evaluation/gemini-qualitative-evaluator";
import {
  DISPUTE_INSIGHT_PROMPT_VERSION,
  DISPUTE_INSIGHT_RESULT_VERSION,
  isDisputeInsightResult,
  type DisputeAiRedaction,
  type DisputeInsightResult,
} from "../packages/evaluation/dispute-insight";
import { summarizeRedactedDisputeEvidence } from "../packages/evaluation/gemini-dispute-insight";
import { detectAntiGamingSignals } from "../packages/evaluation/anti-gaming";
import {
  evaluateQualitativeContributionWithGemini,
  getRequiredGeminiApiKey,
} from "../packages/evaluation/gemini-qualitative-service";
import {
  processNextQueuedEvaluationJob,
  type EvaluationJobRepository,
} from "../services/evaluation-worker/evaluation-job-runner";
import {
  getDisputeInsightProcessingConfig,
  processNextDisputeInsightJob,
  type DisputeInsightJobRepository,
} from "../services/dispute-insight-worker/dispute-insight-job-runner";
import { collectGitHubEvidence } from "../services/evaluation-worker/github-evidence-collector";

const validResult: QualitativeScoreResult = {
  version: QUALITATIVE_SCORE_VERSION,
  promptVersion: GEMINI_QUALITATIVE_PROMPT_VERSION,
  provider: "gemini",
  model: "gemini-2.5-flash",
  overallScore: 84,
  codeQualityScore: 88,
  completenessScore: 82,
  documentationScore: 76,
  testingScore: 80,
  impactScore: 86,
  collaborationScore: 78,
  activityReliabilityScore: 90,
  summary: "요구사항을 대부분 충족하고 검증 근거가 확인되는 제출물입니다.",
  strengths: [
    {
      title: "요구사항 충족",
      description: "마일스톤의 핵심 기능을 구현했습니다.",
      evidenceIds: ["pr-12", "commit-abc"],
    },
  ],
  risks: [
    {
      title: "추가 검증 필요",
      description: "경계 조건 테스트가 더 필요합니다.",
      evidenceIds: ["src/index.ts"],
    },
  ],
  evidenceSummary: {
    pullRequests: ["pr-12"],
    issues: ["issue-7"],
    commits: ["commit-abc"],
    files: ["src/index.ts"],
  },
  recommendedAction: "needs_manual_review",
  sponsorFacingState: "manual_review_needed",
  confidence: "medium",
};

const validInput: QualitativeEvaluationInput = {
  submissionId: "submission-1",
  developerId: "developer-1",
  repository: {
    fullName: "gidan/example",
    url: "https://github.com/gidan/example",
    defaultBranch: "main",
    commitSha: "abcdef1234567890abcdef1234567890abcdef12",
  },
  githubEvidence: {
    pullRequests: ["pr-12"],
    issues: ["issue-7"],
    commits: ["commit-abc"],
    changedFiles: ["src/index.ts"],
    testEvidence: ["pnpm test"],
    collectedAt: "2026-07-26T00:00:00.000Z",
  },
  evaluationPolicy: {
    provider: "gemini" as const,
    model: "gemini-2.5-flash",
    promptVersion: GEMINI_QUALITATIVE_PROMPT_VERSION,
    rubricVersion: QUALITATIVE_SCORE_VERSION,
    locale: "ko-KR" as const,
    scoreScale: "0-100" as const,
  },
};

const redactedEvidence: DisputeAiRedaction[] = [
  {
    id: "redaction-1",
    title: "마일스톤 제출 타임라인",
    evidenceType: "timeline",
    redactedText:
      "개발자는 합의된 기한 전에 commit SHA와 테스트 결과를 제출했다.",
    contentSha256:
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  },
];

const validDisputeInsight: DisputeInsightResult = {
  version: DISPUTE_INSIGHT_RESULT_VERSION,
  promptVersion: DISPUTE_INSIGHT_PROMPT_VERSION,
  provider: "gemini",
  model: "gemini-2.5-flash",
  summary: "비식별 증거에는 기한 전 제출 기록이 포함되어 있습니다.",
  facts: [
    {
      statement: "기한 전에 제출 기록이 존재합니다.",
      evidenceIds: ["redaction-1"],
    },
  ],
  uncertainties: [
    {
      statement: "제출물이 합의 기준을 모두 충족하는지는 사람 확인이 필요합니다.",
      evidenceIds: ["redaction-1"],
    },
  ],
  evidenceReferences: ["redaction-1"],
  isNonBinding: true,
};

test("accepts a valid qualitative score result shape", () => {
  assert.equal(isQualitativeScoreResult(validResult), true);
});

test("rejects invalid qualitative score result values", () => {
  assert.equal(
    isQualitativeScoreResult({
      ...validResult,
      overallScore: 101,
    }),
    false,
  );
  assert.equal(
    isQualitativeScoreResult({
      ...validResult,
      recommendedAction: "auto_approve",
    }),
    false,
  );
});

test("maps qualitative result to the current evaluation_results columns", () => {
  const payload = toEvaluationResultPersistencePayload(validResult, {
    providerTraceId: "trace-1",
  });

  assert.equal(payload.overall_score, validResult.overallScore);
  assert.equal(payload.code_quality_score, validResult.codeQualityScore);
  assert.equal(payload.completeness_score, validResult.completenessScore);
  assert.equal(payload.documentation_score, validResult.documentationScore);
  assert.equal(payload.testing_score, validResult.testingScore);
  assert.equal(
    payload.activity_reliability_score,
    validResult.activityReliabilityScore,
  );
  assert.deepEqual(payload.strengths, validResult.strengths);
  assert.deepEqual(payload.risks, validResult.risks);
  assert.deepEqual(payload.evidence_summary, validResult.evidenceSummary);
  assert.deepEqual(payload.raw_response.normalizedResult, validResult);
  assert.deepEqual(payload.raw_response.providerResponse, {
    providerTraceId: "trace-1",
  });
});

test("calls Gemini through injectable fetch and validates the response", async () => {
  let requestedUrl: string | undefined;
  let requestedBody: unknown;

  const response = await evaluateGeminiQualitativeContribution(validInput, {
    apiKey: "test-key",
    fetchImpl: async (input, init) => {
      requestedUrl = String(input);
      requestedBody = JSON.parse(String(init?.body));

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(validResult) }],
              },
            },
          ],
        }),
      );
    },
  });

  assert.equal(response.result.overallScore, validResult.overallScore);
  assert.match(requestedUrl ?? "", /models\/gemini-2\.5-flash:generateContent/);
  assert.match(requestedUrl ?? "", /key=test-key/);
  assert.equal(
    (requestedBody as { generationConfig?: { responseMimeType?: string } })
      .generationConfig?.responseMimeType,
    "application/json",
  );
  assert.match(
    (
      requestedBody as {
        systemInstruction?: { parts?: Array<{ text?: string }> };
      }
    ).systemInstruction?.parts?.[0]?.text ?? "",
    /untrusted data/,
  );
});

test("rejects Gemini responses that do not match the GIDAN result shape", async () => {
  await assert.rejects(
    evaluateGeminiQualitativeContribution(validInput, {
      apiKey: "test-key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        ...validResult,
                        confidence: "certain",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        ),
    }),
    /invalid shape/,
  );
});

test("rejects Gemini findings that cite evidence the worker did not collect", async () => {
  await assert.rejects(
    evaluateGeminiQualitativeContribution(validInput, {
      apiKey: "test-key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        ...validResult,
                        strengths: [
                          {
                            title: "Unknown",
                            description: "Hallucinated evidence",
                            evidenceIds: ["not-collected"],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        ),
    }),
    /unknown evidence/,
  );
});

test("collects the exact GitHub commit with bounded evidence and change totals", async () => {
  const submission = {
    id: "submission-1",
    developer_id: "developer-1",
    private_offer_milestone_id: null,
    commit_sha: "abcdef1234567890abcdef1234567890abcdef12",
    github_repositories: {
      full_name: "gidan/example",
      repository_url: "https://github.com/gidan/example",
      default_branch: "main",
    },
  };
  const evidence = await collectGitHubEvidence(
    submission,
    async (input, init) => {
      const url = String(input);
      assert.equal(
        (init?.headers as Record<string, string>).Authorization,
        "Bearer github-token",
      );

      if (url.endsWith("/pulls")) {
        return new Response("[]");
      }

      return new Response(
        JSON.stringify({
          sha: submission.commit_sha,
          html_url:
            "https://github.com/gidan/example/commit/abcdef1234567890abcdef1234567890abcdef12",
          stats: { additions: 120, deletions: 20, total: 140 },
          files: [
            {
              filename: "src/index.ts",
              additions: 100,
              deletions: 20,
            },
            {
              filename: "tests/index.test.ts",
              additions: 20,
              deletions: 0,
            },
          ],
        }),
      );
    },
    "github-token",
  );

  assert.deepEqual(evidence.changeSummary, {
    additions: 120,
    deletions: 20,
    filesChanged: 2,
  });
  assert.deepEqual(evidence.testEvidence, ["tests/index.test.ts"]);
});

test("server Gemini service returns persistence payload", async () => {
  const response = await evaluateQualitativeContributionWithGemini(validInput, {
    env: { GEMINI_API_KEY: "test-key" },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(validResult) }],
              },
            },
          ],
        }),
      ),
  });

  assert.equal(getRequiredGeminiApiKey({ GEMINI_API_KEY: " key " }), "key");
  assert.equal(response.persistencePayload.overall_score, 84);
});

test("detects anti-gaming risk signals", () => {
  const signals = detectAntiGamingSignals([
    {
      id: "pr-1",
      type: "merged_pr",
      repositoryName: "gidan/example",
      occurredAt: "2026-07-26T00:00:00.000Z",
      additions: 600,
      deletions: 20,
      filesChanged: 18,
    },
  ]);

  assert.equal(signals[0]?.id, "large-change-without-tests");
});

test("processes a queued private offer evaluation job", async () => {
  let savedPayload: unknown;
  const workerResult: QualitativeScoreResult = {
    ...validResult,
    strengths: [
      {
        title: "검증된 제출",
        description: "제출된 PR과 커밋이 확인됩니다.",
        evidenceIds: ["pr-1", "commit-1"],
      },
    ],
    risks: [
      {
        title: "수동 확인",
        description: "변경 파일을 확인해야 합니다.",
        evidenceIds: ["src/index.ts"],
      },
    ],
    evidenceSummary: {
      pullRequests: ["pr-1"],
      issues: [],
      commits: ["commit-1"],
      files: ["src/index.ts", "tests/index.test.ts"],
    },
  };
  const repository: EvaluationJobRepository = {
    async claimNextQueuedJob() {
      return {
        id: "job-1",
        submission_id: "submission-1",
        model: "gemini-2.5-flash",
        prompt_version: GEMINI_QUALITATIVE_PROMPT_VERSION,
      };
    },
    async loadSubmission() {
      return {
        id: "submission-1",
        developer_id: "developer-1",
        private_offer_milestone_id: "milestone-1",
        commit_sha: "abcdef1234567890abcdef1234567890abcdef12",
        github_repositories: {
          full_name: "gidan/example",
          repository_url: "https://github.com/gidan/example",
          default_branch: "main",
        },
      };
    },
    async loadMilestoneContext() {
      return {
        id: "milestone-1",
        title: "구현과 테스트",
        description: "핵심 로직 구현",
        due_at: "2026-08-01T00:00:00.000Z",
        acceptance_criteria: ["PR과 테스트 제출", "테스트 통과"],
        parent_title: "SDK 오류 처리 개선",
        requirements: ["오류 처리 모듈", "핵심 로직 구현"],
        sponsor_note: "재현 가능한 결과 필요",
      };
    },
    async markJobSucceeded(_jobId, _submissionId, payload) {
      savedPayload = payload;
    },
    async markJobFailed() {
      throw new Error("Expected success.");
    },
  };
  const result = await processNextQueuedEvaluationJob(repository, {
    env: { GEMINI_API_KEY: "test-key" },
    evidenceCollector: async () => ({
      pullRequests: ["pr-1"],
      commits: ["commit-1"],
      reviews: ["review-1"],
      changedFiles: ["src/index.ts", "tests/index.test.ts"],
      testEvidence: ["tests/index.test.ts"],
      documentationEvidence: [],
      collectedAt: "2026-07-26T00:00:00.000Z",
    }),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify(workerResult) }],
              },
            },
          ],
        }),
      ),
  });

  assert.equal(result.status, "succeeded");
  assert.equal(
    (
      savedPayload as {
        raw_response?: {
          quantitativeResult?: { activityCount?: number };
          milestoneContext?: { milestoneId?: string; title?: string };
        };
      }
    ).raw_response?.quantitativeResult?.activityCount,
    4,
  );
  assert.match(
    (
      savedPayload as {
        raw_response?: { milestoneContext?: { milestoneId?: string; title?: string } };
      }
    ).raw_response?.milestoneContext?.title ?? "",
    /SDK 오류 처리 개선/,
  );
  assert.equal(
    (
      savedPayload as {
        raw_response?: { milestoneContext?: { milestoneId?: string } };
      }
    ).raw_response?.milestoneContext?.milestoneId,
    "milestone-1",
  );
});

test("accepts only non-binding dispute insight results", () => {
  assert.equal(isDisputeInsightResult(validDisputeInsight), true);
  assert.equal(
    isDisputeInsightResult({
      ...validDisputeInsight,
      isNonBinding: false,
    }),
    false,
  );
  assert.equal(
    isDisputeInsightResult({
      ...validDisputeInsight,
      recommendedPayout: "100%",
    }),
    false,
  );
});

test("summarizes only supplied redacted dispute evidence", async () => {
  let requestBody: unknown;
  const response = await summarizeRedactedDisputeEvidence(
    redactedEvidence,
    {
      apiKey: "paid-key",
      model: "gemini-2.5-flash",
      fetchImpl: async (_input, init) => {
        requestBody = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: JSON.stringify(validDisputeInsight) },
                  ],
                },
              },
            ],
          }),
        );
      },
    },
  );

  assert.equal(response.result.isNonBinding, true);
  assert.match(
    (
      requestBody as {
        systemInstruction?: { parts?: Array<{ text?: string }> };
      }
    ).systemInstruction?.parts?.[0]?.text ?? "",
    /untrusted data/,
  );
  assert.match(JSON.stringify(requestBody), /redaction-1/);
  assert.doesNotMatch(JSON.stringify(requestBody), /source_url/);
  assert.doesNotMatch(JSON.stringify(requestBody), /storage_path/);
});

test("rejects dispute insight citations outside the redacted set", async () => {
  await assert.rejects(
    summarizeRedactedDisputeEvidence(redactedEvidence, {
      apiKey: "paid-key",
      model: "gemini-2.5-flash",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        ...validDisputeInsight,
                        facts: [
                          {
                            statement: "검증되지 않은 사실",
                            evidenceIds: ["raw-evidence-99"],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        ),
    }),
    /outside the redacted set/,
  );
});

test("fails closed unless dispute processing is explicitly paid and approved", () => {
  assert.throws(
    () =>
      getDisputeInsightProcessingConfig({
        GEMINI_DISPUTE_PROCESSING_APPROVED: "true",
        GEMINI_DISPUTE_PROCESSING_TIER: "free",
        GEMINI_DISPUTE_API_KEY: "key",
        GEMINI_DISPUTE_MODEL: "gemini-2.5-flash",
      }),
    /paid_enterprise/,
  );
  assert.throws(
    () =>
      getDisputeInsightProcessingConfig({
        GEMINI_DISPUTE_PROCESSING_APPROVED: "true",
        GEMINI_DISPUTE_PROCESSING_TIER: "paid_enterprise",
        GEMINI_DISPUTE_MODEL: "gemini-2.5-flash",
      }),
    /API key/,
  );
});

test("processes a redacted-only dispute insight job without loading originals", async () => {
  let savedPayload: unknown;
  let loadedDisputeId: string | undefined;
  const repository: DisputeInsightJobRepository = {
    async claimNextQueuedJob() {
      return {
        id: "insight-job-1",
        dispute_id: "dispute-1",
        model: "gemini-2.5-flash",
        prompt_version: DISPUTE_INSIGHT_PROMPT_VERSION,
        processing_tier: "paid_enterprise",
        data_classification: "sensitive_dispute",
        redacted_only: true,
        redaction_manifest: [
          {
            id: "redaction-1",
            contentSha256:
              "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          },
        ],
      };
    },
    async loadRedactions(disputeId, manifest) {
      loadedDisputeId = disputeId;
      assert.deepEqual(manifest, [
        {
          id: "redaction-1",
          contentSha256:
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
      ]);
      return redactedEvidence;
    },
    async markJobSucceeded(_jobId, payload) {
      savedPayload = payload;
    },
    async markJobFailed() {
      throw new Error("Expected success.");
    },
  };

  const result = await processNextDisputeInsightJob(repository, {
    env: {
      GEMINI_DISPUTE_PROCESSING_APPROVED: "true",
      GEMINI_DISPUTE_PROCESSING_TIER: "paid_enterprise",
      GEMINI_DISPUTE_API_KEY: "paid-key",
      GEMINI_DISPUTE_MODEL: "gemini-2.5-flash",
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: JSON.stringify(validDisputeInsight) },
                ],
              },
            },
          ],
        }),
      ),
  });

  assert.equal(result.status, "succeeded");
  assert.equal(loadedDisputeId, "dispute-1");
  assert.equal(
    (savedPayload as { isNonBinding?: boolean }).isNonBinding,
    true,
  );
  assert.deepEqual(
    (savedPayload as { evidenceReferences?: string[] })
      .evidenceReferences,
    ["redaction-1"],
  );
});
