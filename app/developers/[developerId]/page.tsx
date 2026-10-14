import Link from "next/link";
import { notFound } from "next/navigation";
import { getAddress } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ developerId: string }>;
};

type PublicDeveloperDetail = {
  id: string;
  headline: string;
  developer_display_name: string;
  github_username: string;
  github_avatar_url: string | null;
  repository_full_name: string;
  repository_url: string;
  commit_sha: string;
  skills: string[];
  overall_score: number;
  evaluation_summary: string;
  wallet_address: string;
  wallet_name: string | null;
  dojang_assurance_label: "testnet_faucet" | "upbit_korea";
  public_consent_at: string;
  published_fields: string[];
  evaluated_at: string;
  evaluation_model: string;
  evaluation_prompt_version: string;
  published_at: string;
};

export default async function DeveloperDetailPage({ params }: PageProps) {
  const { developerId } = await params;
  const supabase = await createSupabaseServerClient();
  const [{ data, error }, { data: auth }] = await Promise.all([
    supabase
      .from("public_developer_listings")
      .select(
        "id, headline, developer_display_name, github_username, github_avatar_url, repository_full_name, repository_url, commit_sha, skills, overall_score, evaluation_summary, wallet_address, wallet_name, dojang_assurance_label, public_consent_at, published_fields, evaluated_at, evaluation_model, evaluation_prompt_version, published_at",
      )
      .eq("id", developerId)
      .maybeSingle(),
    supabase.auth.getUser(),
  ]);
  if (error || !data) {
    notFound();
  }
  const listing = data as PublicDeveloperDetail;
  const sponsor = auth.user
    ? await loadSponsorCapability(auth.user.id)
    : null;
  const isIdentityChecked = listing.dojang_assurance_label === "upbit_korea";

  return (
    <main>
      <div className="page page-narrow section-shell">
        <p className="eyebrow">공개 프로필</p>
        <div className="page-head">
          <div className="page-head-row">
            <h1>{listing.developer_display_name}</h1>
            <div className="score">
              <b>{Math.round(listing.overall_score)}</b>
              <span>종합 평가</span>
            </div>
          </div>
          <p>
            @{listing.github_username} · {listing.headline}
          </p>
        </div>

        <div className="stack-lg">
          <div className="notice notice-plain">
            <p>아래 고정 커밋을 근거로 정리한 참고 점수입니다.</p>
          </div>

          <section>
            <div className="section-head">
              <h2>평가 요약</h2>
            </div>
            <div className="panel">
              <div className="prose">
                <p>{listing.evaluation_summary}</p>
              </div>
            </div>
          </section>

          <div className="card-grid card-grid-2">
            <article className="panel">
              <h3 className="panel-title">공개 저장소 근거</h3>
              <div className="stack">
                <dl className="desc-list">
                  <div>
                    <dt>고정 커밋</dt>
                    <dd>
                      {listing.repository_full_name}
                      <br />
                      <code>{listing.commit_sha}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>평가 버전</dt>
                    <dd>{listing.evaluation_prompt_version}</dd>
                  </div>
                  <div>
                    <dt>평가 모델</dt>
                    <dd>{listing.evaluation_model}</dd>
                  </div>
                  <div>
                    <dt>공개 동의</dt>
                    <dd>{formatDate(listing.public_consent_at)}</dd>
                  </div>
                </dl>
                <Link
                  className="link"
                  href={`${listing.repository_url}/commit/${listing.commit_sha}`}
                  rel="noreferrer"
                  target="_blank"
                >
                  GitHub에서 커밋 열기
                </Link>
              </div>
            </article>

            <article className="panel">
              <h3 className="panel-title">지갑</h3>
              <div className="stack">
                <div className="badge-row">
                  {isIdentityChecked ? (
                    <span className="badge badge-ok">신원확인됨</span>
                  ) : (
                    <span className="badge badge-wait">테스트 지갑 확인됨</span>
                  )}
                </div>
                <dl className="facts">
                  <div>
                    <dt>주소</dt>
                    <dd>
                      <span className="addr">
                        <b>{listing.wallet_name ?? "up.id 없음"}</b>
                        <code>{getAddress(listing.wallet_address)}</code>
                      </span>
                    </dd>
                  </div>
                </dl>
                <div className="prose">
                  <p>
                    {isIdentityChecked
                      ? "신원확인된 지갑입니다. 대학생 자격 검증과는 별개입니다."
                      : "테스트넷 Faucet 확인입니다. 실제 신원 확인이 아니며 대학생 자격과도 별개입니다."}
                  </p>
                </div>
              </div>
            </article>
          </div>

          <section>
            <div className="section-head">
              <h2>이 개발자에게 제안</h2>
            </div>
            <div className="panel stack">
              <div className="prose">
                <p>단계와 금액을 정하고 전체 후원금을 먼저 예치합니다.</p>
              </div>
              <div className="button-row">
                {sponsor?.is_verified ? (
                  <Link
                    className="button"
                    href={`/sponsors/agreements/private/new?developer=${encodeURIComponent(listing.id)}`}
                  >
                    제안 작성
                  </Link>
                ) : (
                  <Link className="button" href="/sponsors/profile">
                    후원사 확인 먼저
                  </Link>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

async function loadSponsorCapability(userId: string) {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("sponsors")
    .select("id, is_verified")
    .eq("user_id", userId)
    .maybeSingle();
  return data;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
  }).format(new Date(value));
}
