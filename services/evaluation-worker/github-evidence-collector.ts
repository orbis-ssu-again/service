import type { QualitativeGitHubEvidence } from "../../packages/evaluation/qualitative-evaluation";
import type { SubmissionForEvaluation } from "./evaluation-job-runner";

// TODO: 추후 private repository 평가가 MVP 범위에 포함되면 GitHub 인증 토큰 기반 수집을 추가할 것.
type GitHubCommitResponse = {
  sha: string;
  html_url: string;
  stats?: {
    additions: number;
    deletions: number;
    total: number;
  };
  files?: Array<{
    filename: string;
    additions: number;
    deletions: number;
  }>;
};

type GitHubPullRequestResponse = {
  number: number;
  html_url: string;
  title: string;
};

type GitHubReviewResponse = {
  html_url?: string;
  state: string;
  user?: { login?: string };
};

export async function collectGitHubEvidence(
  submission: SubmissionForEvaluation,
  fetchImpl: typeof fetch = fetch,
  githubToken = process.env.GITHUB_TOKEN?.trim(),
): Promise<QualitativeGitHubEvidence> {
  const repository = submission.github_repositories;
  if (!repository) throw new Error("Submission repository snapshot is missing.");

  const [owner, repo] = repository.full_name.split("/");
  if (
    !owner ||
    !repo ||
    !/^[A-Za-z0-9_.-]+$/.test(owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(repo)
  ) {
    throw new Error("Invalid GitHub repository full name.");
  }

  const commit = await fetchGitHub<GitHubCommitResponse>(
    `/repos/${owner}/${repo}/commits/${submission.commit_sha}`,
    fetchImpl,
    githubToken,
  );
  if (commit.sha.toLowerCase() !== submission.commit_sha.toLowerCase()) {
    throw new Error("GitHub returned a different commit than requested.");
  }
  const pullRequests = await fetchGitHub<GitHubPullRequestResponse[]>(
    `/repos/${owner}/${repo}/commits/${submission.commit_sha}/pulls`,
    fetchImpl,
    githubToken,
  ).catch(() => []);
  const reviews = (
    await Promise.all(
      pullRequests.slice(0, 3).map((pullRequest) =>
        fetchGitHub<GitHubReviewResponse[]>(
          `/repos/${owner}/${repo}/pulls/${pullRequest.number}/reviews`,
          fetchImpl,
          githubToken,
        ).catch(() => []),
      ),
    )
  ).flat();
  const changedFiles = (commit.files ?? [])
    .slice(0, 300)
    .map((file) => sanitizeEvidenceText(file.filename, 500));
  const additions =
    commit.stats?.additions ??
    (commit.files ?? []).reduce(
      (total, file) => total + finiteNonNegative(file.additions),
      0,
    );
  const deletions =
    commit.stats?.deletions ??
    (commit.files ?? []).reduce(
      (total, file) => total + finiteNonNegative(file.deletions),
      0,
    );

  return {
    pullRequests: pullRequests.slice(0, 20).map((pullRequest) =>
      sanitizeEvidenceText(
        `#${pullRequest.number} ${pullRequest.title} ${pullRequest.html_url}`,
        1000,
      ),
    ),
    commits: [sanitizeGitHubUrl(commit.html_url)],
    reviews: reviews.slice(0, 50).map(
      (review) =>
        sanitizeEvidenceText(
          `${review.state}${
            review.user?.login ? ` by ${review.user.login}` : ""
          }${review.html_url ? ` ${review.html_url}` : ""}`,
          1000,
        ),
    ),
    changedFiles,
    testEvidence: changedFiles.filter(isTestFile),
    documentationEvidence: changedFiles.filter(isDocumentationFile),
    changeSummary: {
      additions,
      deletions,
      filesChanged: changedFiles.length,
    },
    collectedAt: new Date().toISOString(),
  };
}

async function fetchGitHub<T>(
  path: string,
  fetchImpl: typeof fetch,
  githubToken?: string,
) {
  const response = await fetchImpl(`https://api.github.com${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "GIDAN-Evaluation-Worker",
      ...(githubToken
        ? { Authorization: `Bearer ${githubToken}` }
        : {}),
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`GitHub evidence request failed: ${response.status}`);
  }

  const body = await response.text();
  if (body.length > 5_000_000) {
    throw new Error("GitHub evidence response exceeded the size limit.");
  }

  return JSON.parse(body) as T;
}

function isTestFile(filename: string) {
  return /(^|\/)(__tests__|tests?|specs?)\/|(\.|-)(test|spec)\.[cm]?[jt]sx?$/iu.test(
    filename,
  );
}

function isDocumentationFile(filename: string) {
  return /(^|\/)(readme|docs?|documentation)(\/|\.|$)|\.(md|mdx|rst)$/iu.test(
    filename,
  );
}

function sanitizeEvidenceText(value: string, maxLength: number) {
  return value
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu,
      "",
    )
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, maxLength);
}

function sanitizeGitHubUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== "github.com") {
    throw new Error("GitHub returned a non-GitHub evidence URL.");
  }

  return url.toString();
}

function finiteNonNegative(value: number) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
