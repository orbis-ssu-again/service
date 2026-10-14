import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { requireGitHubSession } from "@/packages/auth/guards";
import {
  getSubmissionPreview,
  type GitHubSubmissionPreview,
} from "@/packages/github/api";
import { DEFAULT_GEMINI_QUALITATIVE_MODEL } from "@/packages/evaluation/gemini-qualitative-evaluator";
import { GEMINI_QUALITATIVE_PROMPT_VERSION } from "@/packages/evaluation/qualitative-evaluation";

// TODO: 데모 개발자 기준 E2E 제출/평가/검토 흐름을 확인할 것.
export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ repository?: string; submitted?: string; error?: string }>;
};

export default async function GitHubSubmissionPage({
  searchParams,
}: PageProps) {
  const [session, params] = await Promise.all([
    requireGitHubSession("/developer/github/submit"),
    searchParams,
  ]);

  if (!params.repository) {
    redirect("/developer/github");
  }

  let preview: GitHubSubmissionPreview | null = null;
  let errorMessage: string | null = null;

  try {
    preview = await getSubmissionPreview(
      session.github.login,
      params.repository,
    );
  } catch (error) {
    errorMessage =
      error instanceof Error
        ? error.message
        : "제출할 저장소 정보를 확인하지 못했습니다.";
  }

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">평가 버전 고정</p>
            <h1>이 커밋으로 평가를 요청합니다</h1>
            <p>
              고정한 커밋의 변경 내역과 그 커밋이 포함된 PR·리뷰 기록이 근거가
              됩니다.
            </p>
          </div>
        </div>

        {errorMessage || !preview ? (
          <div className="empty">
            <h3>저장소를 확인하지 못했습니다.</h3>
            <p>{errorMessage}</p>
            <Link className="button" href="/developer/github">
              저장소 다시 고르기
            </Link>
          </div>
        ) : (
          <div className="stack-lg">
            {params.submitted ? (
              <div className="notice notice-ok" role="status">
                <strong>평가 요청을 접수했습니다.</strong>
                {/* 평가에 걸리는 시간은 쓰지 않는다. 평가 워커가 스케줄러에
                    등록돼 있지 않아 운영자가 직접 호출할 때까지 대기한다. */}
                <p>근거를 모으는 중입니다.</p>
                <p>
                  <Link className="link" href="/developer">
                    개발자 홈에서 상태 보기
                  </Link>
                </p>
              </div>
            ) : null}
            {params.error === "submission_unavailable" ? (
              <div className="notice notice-risk" role="alert">
                <strong>평가를 요청하지 못했습니다.</strong>
                <p>GitHub 계정과 개발자 프로필 연결을 확인하지 못했습니다.</p>
              </div>
            ) : null}
            {params.error === "submission_limit_reached" ? (
              <div className="notice notice-risk" role="alert">
                <strong>같은 커밋의 재시도 한도를 넘었습니다.</strong>
                <p>다른 커밋이나 다른 저장소로 다시 요청해 주세요.</p>
              </div>
            ) : null}
            {params.error === "repository_changed" ? (
              <div className="notice" role="alert">
                <strong>저장소의 최신 커밋이 바뀌었습니다.</strong>
                <p>아래 커밋 정보를 다시 확인한 뒤 요청해 주세요.</p>
              </div>
            ) : null}

            <div className="panel">
              <div className="stack">
                <div>
                  <h2 className="panel-title">
                    {preview.repository.fullName}
                  </h2>
                  <p className="record-meta">
                    {preview.repository.description ??
                      "설명이 적혀 있지 않은 저장소입니다."}
                  </p>
                </div>

                <dl className="facts">
                  <div>
                    <dt>기본 브랜치</dt>
                    <dd>{preview.repository.defaultBranch}</dd>
                  </div>
                  <div>
                    <dt>고정 커밋</dt>
                    <dd>{preview.commit.sha}</dd>
                  </div>
                  <div>
                    <dt>커밋 시각</dt>
                    <dd>
                      {new Date(preview.commit.committedAt).toLocaleString(
                        "ko-KR",
                      )}
                    </dd>
                  </div>
                </dl>

                <p className="record-meta">
                  커밋 메시지 · {preview.commit.message}
                </p>

                <div className="button-row">
                  <a
                    className="link"
                    href={preview.commit.htmlUrl}
                    rel="noreferrer"
                    target="_blank"
                  >
                    GitHub에서 이 커밋 보기
                  </a>
                  <a
                    className="link"
                    href={preview.repository.htmlUrl}
                    rel="noreferrer"
                    target="_blank"
                  >
                    저장소 보기
                  </a>
                </div>
              </div>
            </div>

            <div className="notice notice-plain">
              <strong>이 평가는 지급을 바꾸지 않습니다.</strong>
              <p>
                공개 프로필에 붙는 참고 근거로만 쓰이며, 계약 승인이나 지급
                상태에는 영향을 주지 않습니다.
              </p>
              <p>
                소스 코드 본문은 모델에 전달하지 않습니다. 바뀐 파일 이름과
                규모, PR과 리뷰 기록만 근거로 씁니다.
              </p>
            </div>

            <div className="button-row">
              <form action={submitPortfolioForEvaluation}>
                <input
                  type="hidden"
                  name="repositoryName"
                  value={preview.repository.name}
                />
                <input
                  type="hidden"
                  name="expectedCommitSha"
                  value={preview.commit.sha}
                />
                <button className="button" type="submit">
                  커밋 고정하고 평가 요청
                </button>
              </form>
              <Link className="link" href="/developer/github">
                저장소 다시 고르기
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

type SupabaseSubmitResponse<T> = Promise<{
  data: T | null;
  error: { message: string } | null;
}>;

type SupabaseSubmitQuery<T> = PromiseLike<{
  data: T | null;
  error: { message: string } | null;
}> & {
  eq(column: string, value: unknown): SupabaseSubmitQuery<T>;
  is(column: string, value: null): SupabaseSubmitQuery<T>;
  neq(column: string, value: unknown): SupabaseSubmitQuery<T>;
  order(column: string, options: { ascending: boolean }): SupabaseSubmitQuery<T>;
  limit(count: number): SupabaseSubmitQuery<T>;
  select(columns: string): SupabaseSubmitQuery<T>;
  insert(values: Record<string, unknown>): SupabaseSubmitQuery<T>;
  update(values: Record<string, unknown>): SupabaseSubmitQuery<T>;
  upsert(
    values: Record<string, unknown>,
    options?: { onConflict?: string },
  ): SupabaseSubmitQuery<T>;
  maybeSingle(): SupabaseSubmitResponse<T>;
  single(): SupabaseSubmitResponse<T>;
};

type SupabaseSubmitClient = {
  from<T>(table: string): SupabaseSubmitQuery<T>;
};

type SubmissionAttempt = {
  id: string;
  github_repository_id: string;
  commit_sha: string;
};

type EvaluationJobAttempt = {
  id: string;
  attempt: number;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
};

async function submitPortfolioForEvaluation(formData: FormData) {
  "use server";

  const repositoryName = String(formData.get("repositoryName") ?? "");
  const supabase =
    createSupabaseAdminClient() as unknown as SupabaseSubmitClient;
  const session = await requireGitHubSession("/developer/github/submit");
  const expectedCommitSha = String(formData.get("expectedCommitSha") ?? "");

  let preview: GitHubSubmissionPreview;

  try {
    preview = await getSubmissionPreview(
      session.github.login,
      repositoryName,
    );
  } catch {
    redirect(
      `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&error=submission_unavailable`,
    );
  }

  if (preview.commit.sha !== expectedCommitSha) {
    redirect(
      `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&error=repository_changed`,
    );
  }

  const { account, developer } = await loadDeveloperAccount(
    supabase,
    session.github.githubUserId,
  );

  if (!account || !developer) {
    redirect(
      `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&error=submission_unavailable`,
    );
  }

  const { data: repository } = await supabase
    .from<{ id: string }>("github_repositories")
    .upsert(
      {
        user_id: account.user_id,
        github_repository_id: preview.repository.id,
        full_name: preview.repository.fullName,
        repository_url: preview.repository.htmlUrl,
        default_branch: preview.repository.defaultBranch,
        visibility: "public",
      },
      { onConflict: "user_id,github_repository_id" },
    )
    .select("id")
    .single();

  if (!repository) {
    redirect(
      `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&error=submission_unavailable`,
    );
  }

  // Both null filters are required. A canonical milestone evidence submission
  // also carries private_offer_milestone_id = null -- it is bound through
  // milestone_submission_id instead -- so filtering on the offer column alone
  // would hand a portfolio request the row that belongs to a paid milestone.
  // These are exactly the two predicates of
  // project_submissions_portfolio_commit_unique_idx (20260730050000).
  const { data: existingSubmissions } = await supabase
    .from<SubmissionAttempt[]>("project_submissions")
    .select("id, github_repository_id, commit_sha")
    .eq("developer_id", developer.id)
    .eq("github_repository_id", repository.id)
    .is("private_offer_milestone_id", null)
    .is("milestone_submission_id", null);
  const previousAttempts = existingSubmissions ?? [];
  let submission = previousAttempts.find(
    (item) =>
      item.github_repository_id === repository.id &&
      item.commit_sha === preview.commit.sha,
  );

  if (!submission) {
    const { data } = await supabase
      .from<SubmissionAttempt>("project_submissions")
      .insert({
        developer_id: developer.id,
        github_repository_id: repository.id,
        private_offer_milestone_id: null,
        milestone_submission_id: null,
        commit_sha: preview.commit.sha,
        status: "queued",
      })
      .select("id, github_repository_id, commit_sha")
      .single();
    submission = data ?? undefined;
  }

  if (!submission) {
    redirect(
      `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&error=submission_unavailable`,
    );
  }

  const { data: latestJob } = await supabase
    .from<EvaluationJobAttempt>("evaluation_jobs")
    .select("id, attempt, status")
    .eq("submission_id", submission.id)
    .order("attempt", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!latestJob || ["failed", "cancelled"].includes(latestJob.status)) {
    const nextAttempt = latestJob ? latestJob.attempt + 1 : 1;

    if (nextAttempt > 2) {
      redirect(
        `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&error=submission_limit_reached`,
      );
    }

    await supabase
      .from("evaluation_jobs")
      .upsert(
        {
          submission_id: submission.id,
          attempt: nextAttempt,
          provider: "gemini",
          model: DEFAULT_GEMINI_QUALITATIVE_MODEL,
          prompt_version: GEMINI_QUALITATIVE_PROMPT_VERSION,
          status: "queued",
        },
        { onConflict: "submission_id,attempt" },
      )
      .select("id")
      .single();
  }

  redirect(
    `/developer/github/submit?repository=${encodeURIComponent(repositoryName)}&submitted=1`,
  );
}

async function loadDeveloperAccount(
  supabase: SupabaseSubmitClient,
  githubUserId: number,
) {
  const { data: account } = await supabase
    .from<{ user_id: string }>("github_accounts")
    .select("user_id")
    .eq("github_user_id", githubUserId)
    .maybeSingle();
  let developer: { id: string } | null = null;

  if (account) {
    const { data } = await supabase
      .from<{ id: string }>("developers")
      .select("id")
      .eq("user_id", account.user_id)
      .maybeSingle();
    developer = data;
  }

  return { account, developer };
}
