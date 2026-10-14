import Link from "next/link";
import { requireDeveloperSession } from "@/packages/auth/guards";
import {
  listPublicRepositories,
  type GitHubRepository,
} from "@/packages/github/api";

export const dynamic = "force-dynamic";

const errorMessages: Record<string, string> = {
  configuration:
    "GitHub 연결 설정이 아직 완료되지 않았습니다. 로컬 환경변수를 확인해 주세요.",
  invalid_state:
    "연결 요청이 만료되었거나 안전하게 확인되지 않았습니다. 다시 연결해 주세요.",
  github_connection_failed:
    "GitHub 계정을 연결하지 못했습니다. 다시 시도해 주세요.",
};

type PageProps = {
  searchParams: Promise<{ error?: string }>;
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(
    new Date(value),
  );
}

export default async function GitHubConnectionPage({
  searchParams,
}: PageProps) {
  const [session, params] = await Promise.all([
    requireDeveloperSession("/developer/github"),
    searchParams,
  ]);
  const errorMessage = params.error
    ? errorMessages[params.error] ?? "GitHub 연결 중 오류가 발생했습니다."
    : null;

  // Login is wallet-first, so a developer reaches this page before GitHub is
  // linked. GitHub is required only from here on, because evidence collection
  // reads public repositories and commits.
  if (!session.github) {
    return (
      <main>
        <div className="page page-narrow section-shell">
          <div className="stack">
            <Link className="link-quiet" href="/developer">
              개발자 홈으로
            </Link>
            <div className="page-head">
              <p className="eyebrow">기여 평가</p>
              <h1>GitHub 계정을 연결합니다</h1>
              <p>
                GitHub 계정 확인에만 권한을 요청합니다. 저장소는 공개된 내용만
                읽습니다.
              </p>
            </div>
          </div>

          <div className="stack-lg">
            {errorMessage ? (
              <div className="notice notice-risk" role="alert">
                <strong>GitHub를 연결하지 못했습니다.</strong>
                <p>{errorMessage}</p>
              </div>
            ) : null}

            <div className="panel">
              <h2 className="panel-title">GIDAN이 읽는 정보</h2>
              <dl className="desc-list">
                <div>
                  <dt>GitHub 계정</dt>
                  <dd>계정 소유 확인</dd>
                </div>
                <div>
                  <dt>공개 저장소 목록</dt>
                  <dd>평가할 저장소 선택</dd>
                </div>
                <div>
                  <dt>커밋 SHA</dt>
                  <dd>평가 버전 고정</dd>
                </div>
              </dl>
              <p className="field-hint">
                소스 코드 본문은 모델에 전달하지 않습니다. 바뀐 파일 이름과
                규모, PR과 리뷰 기록만 근거로 씁니다.
              </p>
              <p className="field-hint">
                GitHub 접근 토큰은 GIDAN 데이터베이스에 저장하지 않습니다.
              </p>
            </div>

            <div className="button-row">
              <Link
                className="button"
                href="/api/auth/github/link?next=/developer/github"
              >
                GitHub 계정 연결
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const github = session.github;
  let repositories: GitHubRepository[] = [];
  let repositoryError: string | null = null;

  try {
    repositories = await listPublicRepositories(github.login);
  } catch {
    repositoryError =
      "GitHub 저장소 목록을 불러오지 못했습니다. 다시 시도해 주세요.";
  }

  return (
    <main>
      <div className="page section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">기여 평가</p>
            <h1>평가받을 커밋을 고릅니다</h1>
            <p>
              공개 저장소의 커밋 하나를 고정해 평가합니다. 고정한 커밋의 변경
              내역과 그 커밋이 포함된 PR·리뷰 기록이 근거가 됩니다.
            </p>
          </div>
        </div>

        <div className="stack-lg">
          {errorMessage ? (
            <div className="notice notice-risk" role="alert">
              <strong>GitHub 연결 중 문제가 있었습니다.</strong>
              <p>{errorMessage}</p>
            </div>
          ) : null}

          <div className="panel panel-quiet">
            <div className="panel-head">
              <div>
                <h2>연결된 GitHub</h2>
                <p className="record-meta">
                  {github.name ?? github.login} · @{github.login}
                </p>
              </div>
              <form action="/api/auth/signout" method="post">
                <button
                  className="button button-secondary button-small"
                  type="submit"
                >
                  로그아웃
                </button>
              </form>
            </div>
            <p className="field-hint">
              GitHub 계정 확인에만 권한을 요청합니다. 저장소는 공개된 내용만
              읽습니다.
            </p>
            <p className="field-hint">
              소스 코드 본문은 모델에 전달하지 않습니다. 바뀐 파일 이름과 규모,
              PR과 리뷰 기록만 근거로 씁니다.
            </p>
          </div>

          {repositoryError ? (
            <div className="notice notice-risk" role="alert">
              <strong>저장소 목록을 불러오지 못했습니다.</strong>
              <p>{repositoryError}</p>
            </div>
          ) : null}

          {!repositoryError && repositories.length === 0 ? (
            <div className="empty">
              <h3>평가할 수 있는 공개 저장소가 없습니다.</h3>
              <p>
                포크가 아닌 공개 저장소를 만들면 이 목록에 바로 나타납니다.
              </p>
            </div>
          ) : null}

          {repositories.length > 0 ? (
            <div className="card-grid">
              {repositories.map((repository) => (
                <article className="panel" key={repository.id}>
                  <div className="stack">
                    <div>
                      <h2 className="panel-title">{repository.name}</h2>
                      <p className="record-meta">
                        {repository.description ??
                          "설명이 적혀 있지 않은 저장소입니다."}
                      </p>
                    </div>
                    <div className="tags">
                      {repository.language ? (
                        <span>{repository.language}</span>
                      ) : null}
                      <span>별 {repository.stars}</span>
                      <span>{repository.defaultBranch}</span>
                    </div>
                    <p className="record-meta">
                      최근 업데이트 {formatDate(repository.updatedAt)}
                    </p>
                    <Link
                      className="link"
                      href={`/developer/github/submit?repository=${encodeURIComponent(repository.name)}`}
                    >
                      커밋 고르기
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
