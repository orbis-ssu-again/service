import {
  DEFAULT_GEMINI_QUALITATIVE_MODEL,
} from "../../packages/evaluation/gemini-qualitative-evaluator";
import {
  evaluateQualitativeContributionWithGemini,
  type GeminiQualitativeServiceOptions,
} from "../../packages/evaluation/gemini-qualitative-service";
import { detectAntiGamingSignals } from "../../packages/evaluation/anti-gaming";
import {
  calculateQuantitativeContributionScore,
  type ContributionActivity,
} from "../../packages/evaluation/quantitative-score";
import { collectGitHubEvidence } from "./github-evidence-collector";
import {
  GEMINI_QUALITATIVE_PROMPT_VERSION,
  QUALITATIVE_SCORE_VERSION,
  type EvaluationResultPersistencePayload,
  type QualitativeEvaluationInput,
  type QualitativeGitHubEvidence,
  type QualitativeMilestoneContext,
} from "../../packages/evaluation/qualitative-evaluation";

type SupabaseError = { message: string };
type SupabaseResponse<T> = Promise<{ data: T | null; error: SupabaseError | null }>;
type SupabaseReadQuery<T> = {
  eq(column: string, value: unknown): SupabaseReadQuery<T>;
  order(column: string, options: { ascending: boolean }): SupabaseReadQuery<T>;
  limit(count: number): SupabaseReadQuery<T>;
  maybeSingle(): SupabaseResponse<T>;
  single(): SupabaseResponse<T>;
};
type SupabaseWriteQuery<T> = {
  eq(column: string, value: unknown): SupabaseWriteQuery<T>;
  select(columns: string): SupabaseReadQuery<T>;
};
type SupabaseInsertQuery<T> = {
  select(columns: string): SupabaseReadQuery<T>;
};
type SupabaseTable<T> = {
  select(columns: string): SupabaseReadQuery<T>;
  update(values: Record<string, unknown>): SupabaseWriteQuery<T>;
  insert(values: Record<string, unknown>): SupabaseInsertQuery<T>;
};

export type SupabaseEvaluationClient = {
  from<T>(table: string): SupabaseTable<T>;
  rpc<T>(
    functionName: string,
    args?: Record<string, unknown>,
  ): SupabaseResponse<T>;
};

export type EvaluationJobRecord = {
  id: string;
  submission_id: string;
  model: string;
  prompt_version: string;
};

export type SubmissionForEvaluation = {
  id: string;
  developer_id: string;
  private_offer_milestone_id: string | null;
  milestone_submission_id?: string | null;
  commit_sha: string;
  github_repositories: {
    full_name: string;
    repository_url: string;
    default_branch: string;
  } | null;
};

export type MilestoneForEvaluation = {
  id: string;
  title: string;
  description: string | null;
  due_at: string | null;
  acceptance_criteria: string[];
  parent_title: string;
  requirements: string[];
  sponsor_note: string | null;
};

type PrivateOfferMilestoneForEvaluation = {
  id: string;
  title: string;
  description: string | null;
  due_at: string | null;
  payment_condition: string;
  private_offers: {
    title: string;
    deliverable: string;
    acceptance_criteria: string;
    sponsor_message: string | null;
  } | null;
};

type CanonicalMilestoneSubmissionForEvaluation = {
  id: string;
  agreement_milestones: {
    id: string;
    title: string;
    description: string | null;
    due_at: string;
    acceptance_criteria: string | null;
    agreements: {
      canonical_listing: {
        title?: unknown;
        summary?: unknown;
      } | null;
    } | null;
  } | null;
};

export type EvaluationJobRepository = {
  claimNextQueuedJob(): Promise<EvaluationJobRecord | null>;
  loadSubmission(submissionId: string): Promise<SubmissionForEvaluation>;
  loadMilestoneContext(
    developerId: string,
    milestoneId?: string | null,
    milestoneSubmissionId?: string | null,
  ): Promise<MilestoneForEvaluation | null>;
  markJobSucceeded(
    jobId: string,
    submissionId: string,
    payload: EvaluationResultPersistencePayload,
  ): Promise<void>;
  markJobFailed(
    jobId: string,
    submissionId: string,
    message: string,
  ): Promise<void>;
};

export type EvaluationEvidenceCollector = (
  submission: SubmissionForEvaluation,
) => Promise<QualitativeGitHubEvidence>;

export type EvaluationJobRunnerOptions = GeminiQualitativeServiceOptions & {
  evidenceCollector?: EvaluationEvidenceCollector;
};

export type EvaluationJobRunnerResult =
  | { status: "idle" }
  | { status: "succeeded"; jobId: string; submissionId: string }
  | { status: "failed"; jobId: string; submissionId: string; message: string };

export function createSupabaseEvaluationJobRepository(
  supabase: SupabaseEvaluationClient,
): EvaluationJobRepository {
  return {
    async claimNextQueuedJob() {
      const { data, error } = await supabase.rpc<EvaluationJobRecord[]>(
        "claim_evaluation_job",
      );

      if (error) throw new Error(error.message);
      return data?.[0] ?? null;
    },

    async loadSubmission(submissionId) {
      const { data, error } = await supabase
        .from<SubmissionForEvaluation>("project_submissions")
        .select(
          [
            "id",
            "developer_id",
            "private_offer_milestone_id",
            "milestone_submission_id",
            "commit_sha",
            "github_repositories(full_name, repository_url, default_branch)",
          ].join(", "),
        )
        .eq("id", submissionId)
        .single();

      if (error) throw new Error(error.message);
      if (!data?.github_repositories) {
        throw new Error("Submission repository snapshot is missing.");
      }

      return data;
    },

    async loadMilestoneContext(
      developerId,
      milestoneId,
      milestoneSubmissionId,
    ) {
      if (milestoneSubmissionId) {
        const { data, error } = await supabase
          .from<CanonicalMilestoneSubmissionForEvaluation>(
            "milestone_submissions",
          )
          .select(
            [
              "id",
              "agreement_milestones!inner(id, title, description, due_at, acceptance_criteria, agreements!inner(canonical_listing))",
            ].join(", "),
          )
          .eq("id", milestoneSubmissionId)
          .eq("developer_id", developerId)
          .maybeSingle();
        if (error) throw new Error(error.message);
        const milestone = data?.agreement_milestones;
        if (!milestone) return null;
        const listing = milestone.agreements?.canonical_listing;
        const parentTitle =
          listing && typeof listing.title === "string"
            ? listing.title
            : "GIDAN agreement";
        const summary =
          listing && typeof listing.summary === "string"
            ? listing.summary
            : null;
        return {
          id: milestone.id,
          title: milestone.title,
          description: milestone.description,
          due_at: milestone.due_at,
          acceptance_criteria: milestone.acceptance_criteria
            ? [milestone.acceptance_criteria]
            : [],
          parent_title: parentTitle,
          requirements: [summary, milestone.description].filter(isString),
          sponsor_note: null,
        };
      }
      if (!milestoneId) return null;

      const query = supabase
        .from<PrivateOfferMilestoneForEvaluation>("private_offer_milestones")
        .select(
          [
            "id",
            "title",
            "description",
            "due_at",
            "payment_condition",
            "private_offers!inner(title, deliverable, acceptance_criteria, sponsor_message)",
          ].join(", "),
        )
        .eq("private_offers.developer_id", developerId)
        .eq("id", milestoneId);

      const { data, error } = await query.maybeSingle();

      if (error) throw new Error(error.message);
      const offer = data?.private_offers;
      if (!data || !offer) return null;
      return {
        id: data.id,
        title: data.title,
        description: data.description,
        due_at: data.due_at,
        acceptance_criteria: [
          offer.acceptance_criteria,
          data.payment_condition,
        ],
        parent_title: offer.title,
        requirements: [offer.deliverable, data.description].filter(isString),
        sponsor_note: offer.sponsor_message,
      };
    },

    async markJobSucceeded(jobId, submissionId, payload) {
      const { data, error } = await supabase.rpc<boolean>(
        "complete_evaluation_job",
        {
          requested_job_id: jobId,
          requested_submission_id: submissionId,
          result_payload: payload,
        },
      );
      if (error) throw new Error(error.message);
      if (!data) {
        throw new Error("Evaluation job was no longer running.");
      }
    },

    async markJobFailed(jobId, submissionId, message) {
      const { data, error } = await supabase.rpc<boolean>(
        "fail_evaluation_job",
        {
          requested_job_id: jobId,
          requested_submission_id: submissionId,
          requested_error_message: message,
        },
      );
      if (error) throw new Error(error.message);
      if (!data) {
        throw new Error("Evaluation job was no longer running.");
      }
    },
  };
}

export async function processNextQueuedEvaluationJob(
  repository: EvaluationJobRepository,
  options: EvaluationJobRunnerOptions = {},
): Promise<EvaluationJobRunnerResult> {
  const job = await repository.claimNextQueuedJob();

  if (!job) return { status: "idle" };

  try {
    if (job.prompt_version !== GEMINI_QUALITATIVE_PROMPT_VERSION) {
      throw new Error(`Unsupported prompt version: ${job.prompt_version}`);
    }

    const submission = await repository.loadSubmission(job.submission_id);
    const githubEvidence = options.evidenceCollector
      ? await options.evidenceCollector(submission)
      : await collectGitHubEvidence(submission);
    const activities = toContributionActivities(submission, githubEvidence);
    const quantitativeResult =
      calculateQuantitativeContributionScore(activities);
    const antiGamingSignals = detectAntiGamingSignals(activities);
    const milestoneContext = toMilestoneContext(
      await repository.loadMilestoneContext(
        submission.developer_id,
        submission.private_offer_milestone_id,
        submission.milestone_submission_id,
      ),
    );
    const response = await evaluateQualitativeContributionWithGemini(
      buildEvaluationInput(
        job,
        submission,
        githubEvidence,
        quantitativeResult,
        milestoneContext,
      ),
      options,
    );

    // TODO: 추후 검토 화면 고도화 완료 시, 정식 컬럼 분리 여부를 검토할 것.
    response.persistencePayload.raw_response.quantitativeResult =
      quantitativeResult;
    response.persistencePayload.raw_response.antiGamingSignals =
      antiGamingSignals;
    response.persistencePayload.raw_response.milestoneContext =
      milestoneContext;

    await repository.markJobSucceeded(
      job.id,
      submission.id,
      response.persistencePayload,
    );

    return { status: "succeeded", jobId: job.id, submissionId: submission.id };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Evaluation job failed.";
    await repository.markJobFailed(job.id, job.submission_id, message);
    return {
      status: "failed",
      jobId: job.id,
      submissionId: job.submission_id,
      message,
    };
  }
}

function buildEvaluationInput(
  job: EvaluationJobRecord,
  submission: SubmissionForEvaluation,
  githubEvidence: QualitativeGitHubEvidence,
  quantitativeResult: ReturnType<typeof calculateQuantitativeContributionScore>,
  milestoneContext?: QualitativeMilestoneContext,
): QualitativeEvaluationInput {
  const repository = submission.github_repositories;
  if (!repository) throw new Error("Submission repository snapshot is missing.");

  return {
    submissionId: submission.id,
    developerId: submission.developer_id,
    repository: {
      fullName: repository.full_name,
      url: repository.repository_url,
      defaultBranch: repository.default_branch,
      commitSha: submission.commit_sha,
    },
    githubEvidence,
    quantitativeResult,
    milestoneContext,
    evaluationPolicy: {
      provider: "gemini",
      model: job.model || DEFAULT_GEMINI_QUALITATIVE_MODEL,
      promptVersion: GEMINI_QUALITATIVE_PROMPT_VERSION,
      rubricVersion: QUALITATIVE_SCORE_VERSION,
      locale: "ko-KR",
      scoreScale: "0-100",
    },
  };
}

function toMilestoneContext(
  milestone: MilestoneForEvaluation | null,
): QualitativeMilestoneContext | undefined {
  if (!milestone) return undefined;

  return {
    milestoneId: milestone.id,
    title: `${milestone.parent_title} / ${milestone.title}`,
    requirements: milestone.requirements,
    acceptanceCriteria: milestone.acceptance_criteria,
    deadline: milestone.due_at ?? undefined,
    sponsorNotes: milestone.sponsor_note ?? undefined,
  };
}

function toContributionActivities(
  submission: SubmissionForEvaluation,
  evidence: QualitativeGitHubEvidence,
): ContributionActivity[] {
  const repositoryName =
    submission.github_repositories?.full_name ?? "unknown";
  const occurredAt = evidence.collectedAt;
  const filesChanged =
    evidence.changeSummary?.filesChanged ??
    evidence.changedFiles?.length ??
    0;
  const additions = evidence.changeSummary?.additions ?? 0;
  const deletions = evidence.changeSummary?.deletions ?? 0;
  const activities: ContributionActivity[] = [
    {
      id: `commit-${submission.commit_sha}`,
      type: "commit",
      repositoryName,
      occurredAt,
      additions,
      deletions,
      filesChanged,
    },
  ];

  if (evidence.pullRequests?.length) {
    activities.push({
      id: evidence.pullRequests[0] ?? `pr-${submission.commit_sha}`,
      type: "merged_pr",
      repositoryName,
      occurredAt,
      additions,
      deletions,
      filesChanged,
    });
  }
  if (evidence.reviews?.length) {
    activities.push({
      id: `reviews-${submission.commit_sha}`,
      type: "code_review",
      repositoryName,
      occurredAt,
    });
  }
  if (evidence.testEvidence?.length) {
    activities.push({
      id: `tests-${submission.commit_sha}`,
      type: "test_change",
      repositoryName,
      occurredAt,
      filesChanged: evidence.testEvidence.length,
    });
  }
  if (evidence.documentationEvidence?.length) {
    activities.push({
      id: `docs-${submission.commit_sha}`,
      type: "documentation_change",
      repositoryName,
      occurredAt,
      filesChanged: evidence.documentationEvidence.length,
    });
  }

  return activities;
}

function isString(value: string | null | undefined): value is string {
  return typeof value === "string" && value.length > 0;
}
