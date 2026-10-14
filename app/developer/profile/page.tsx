import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireGitHubSession } from "@/packages/auth/guards";
import { PublishProfileClient } from "./PublishProfileClient";

export const dynamic = "force-dynamic";

type SubmissionRow = {
  id: string;
  commit_sha: string;
  github_repositories: {
    full_name: string;
  } | null;
};

export default async function DeveloperProfilePage() {
  await requireGitHubSession("/developer/profile");

  const supabase = await createSupabaseServerClient();
  const [{ data: submissions }, { data: wallets }] = await Promise.all([
    supabase
      .from("project_submissions")
      .select("id, commit_sha, github_repositories(full_name)")
      .in("status", ["review_required", "completed"])
      .order("evaluation_completed_at", { ascending: false }),
    supabase
      .from("wallets")
      .select("address")
      .eq("is_primary", true)
      .limit(1),
  ]);
  const options = ((submissions ?? []) as unknown as SubmissionRow[]).map(
    (submission) => ({
      id: submission.id,
      commitSha: submission.commit_sha,
      repositoryName:
        submission.github_repositories?.full_name ?? "GitHub repository",
    }),
  );
  const walletAddress =
    (wallets?.[0]?.address as string | undefined) ?? null;

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">프로필 공개</p>
            <h1>누구나 볼 수 있는 내용을 정합니다</h1>
            <p>
              평가 완료, 대학생 자격, 지갑 확인이 모두 끝나야 공개됩니다. 공개
              직전에 지갑 확인을 다시 확인합니다.
            </p>
          </div>
        </div>

        <div className="stack-lg">
          {!walletAddress ? (
            <div className="notice">
              <strong>먼저 지갑을 확인해 주세요.</strong>
              <p>
                공개 프로필에는 지갑 주소와 지갑 확인 결과가 함께 올라갑니다.
              </p>
              <p>
                <Link className="link" href="/developer/wallet">
                  지갑 확인하러 가기
                </Link>
              </p>
            </div>
          ) : null}

          <PublishProfileClient
            submissions={options}
            walletAddress={walletAddress}
          />
        </div>
      </div>
    </main>
  );
}
