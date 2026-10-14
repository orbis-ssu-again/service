const GITHUB_API_VERSION = "2022-11-28";

type GitHubApiError = {
  message?: string;
};

export type GitHubRepository = {
  id: number;
  name: string;
  fullName: string;
  description: string | null;
  htmlUrl: string;
  language: string | null;
  defaultBranch: string;
  updatedAt: string;
  stars: number;
};

export type GitHubSubmissionPreview = {
  repository: GitHubRepository;
  commit: {
    sha: string;
    shortSha: string;
    message: string;
    htmlUrl: string;
    committedAt: string;
  };
};

async function parseGitHubResponse<T>(response: Response) {
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as GitHubApiError;
    throw new Error(body.message ?? `GitHub API request failed (${response.status}).`);
  }

  return response.json() as Promise<T>;
}

function githubHeaders(accessToken?: string) {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

export async function listPublicRepositories(username: string) {
  const query = new URLSearchParams({
    type: "owner",
    sort: "updated",
    direction: "desc",
    per_page: "100",
  });
  const response = await fetch(
    `https://api.github.com/users/${encodeURIComponent(username)}/repos?${query}`,
    {
      headers: githubHeaders(),
      cache: "no-store",
    },
  );
  const repositories = await parseGitHubResponse<
    Array<{
      id: number;
      name: string;
      full_name: string;
      description: string | null;
      html_url: string;
      language: string | null;
      default_branch: string;
      updated_at: string;
      stargazers_count: number;
      fork: boolean;
      archived: boolean;
      disabled: boolean;
    }>
  >(response);

  return repositories
    .filter(
      (repository) =>
        !repository.fork && !repository.archived && !repository.disabled,
    )
    .map(
      (repository) =>
        ({
          id: repository.id,
          name: repository.name,
          fullName: repository.full_name,
          description: repository.description,
          htmlUrl: repository.html_url,
          language: repository.language,
          defaultBranch: repository.default_branch,
          updatedAt: repository.updated_at,
          stars: repository.stargazers_count,
        }) satisfies GitHubRepository,
    );
}

export async function getSubmissionPreview(
  owner: string,
  repositoryName: string,
) {
  const repositoryResponse = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repositoryName)}`,
    {
      headers: githubHeaders(),
      cache: "no-store",
    },
  );
  const repository = await parseGitHubResponse<{
    id: number;
    name: string;
    full_name: string;
    description: string | null;
    html_url: string;
    language: string | null;
    default_branch: string;
    updated_at: string;
    stargazers_count: number;
    private: boolean;
    fork: boolean;
    archived: boolean;
    disabled: boolean;
  }>(repositoryResponse);

  if (
    repository.private ||
    repository.fork ||
    repository.archived ||
    repository.disabled
  ) {
    throw new Error("현재 MVP에서는 공개된 원본 저장소만 제출할 수 있습니다.");
  }

  const commitResponse = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repositoryName)}/commits/${encodeURIComponent(repository.default_branch)}`,
    {
      headers: githubHeaders(),
      cache: "no-store",
    },
  );
  const commit = await parseGitHubResponse<{
    sha: string;
    html_url: string;
    commit: {
      message: string;
      committer: { date: string };
    };
  }>(commitResponse);

  return {
    repository: {
      id: repository.id,
      name: repository.name,
      fullName: repository.full_name,
      description: repository.description,
      htmlUrl: repository.html_url,
      language: repository.language,
      defaultBranch: repository.default_branch,
      updatedAt: repository.updated_at,
      stars: repository.stargazers_count,
    },
    commit: {
      sha: commit.sha,
      shortSha: commit.sha.slice(0, 7),
      message: commit.commit.message.split("\n")[0],
      htmlUrl: commit.html_url,
      committedAt: commit.commit.committer.date,
    },
  } satisfies GitHubSubmissionPreview;
}
