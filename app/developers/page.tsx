import Link from "next/link";
import { hasSupabasePublicConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = {
  title: "개발자",
  description:
    "고정한 커밋, 평가 근거, 대학생 자격, 지갑 확인을 함께 봅니다. 평가 점수는 참고이고 후원 결정을 대신하지 않습니다.",
};

export const dynamic = "force-dynamic";

type PublicDeveloperListing = {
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
  published_at: string;
};

export default async function DevelopersPage() {
  const isConfigured = hasSupabasePublicConfig();
  const liveListings = await loadPublicListings();

  return (
    <main>
      <div className="page section-shell">
        <p className="eyebrow">공개 프로필</p>
        <div className="page-head">
          <h1>커밋 수가 아니라 무엇을 고쳤는지 봅니다</h1>
          <p>
            고정한 커밋, 평가 근거, 대학생 자격, 지갑 확인을 함께 봅니다. 평가
            점수는 참고이고 후원 결정을 대신하지 않습니다.
          </p>
        </div>

        <section>
          <div className="section-head">
            <h2>공개 프로필 {liveListings.length}명</h2>
          </div>

          {!isConfigured ? (
            <div className="empty">
              <h3>공개 데이터가 연결되지 않았습니다</h3>
              <p>예시 데이터를 대신 보여주지 않습니다.</p>
            </div>
          ) : liveListings.length === 0 ? (
            <div className="empty">
              <h3>공개된 프로필이 아직 없습니다</h3>
              <p>평가를 마치고 자격과 지갑 확인을 거치면 여기에 올라옵니다.</p>
              <Link className="link" href="/developer/profile">
                프로필 공개
              </Link>
            </div>
          ) : (
            <ul className="record-list">
              {liveListings.map((listing) => (
                <li key={listing.id}>
                  <Link
                    className="record"
                    href={`/developers/${encodeURIComponent(listing.id)}`}
                  >
                    <div className="record-main">
                      <h3 className="record-title">
                        {listing.developer_display_name}
                      </h3>
                      <p className="record-meta">
                        @{listing.github_username} · {listing.headline}
                      </p>
                      <div className="badge-row">
                        {listing.dojang_assurance_label === "upbit_korea" ? (
                          <span className="badge badge-ok">신원확인됨</span>
                        ) : (
                          <span className="badge badge-wait">
                            테스트 지갑 확인됨
                          </span>
                        )}
                      </div>
                      <p className="record-meta">평가 근거 보기</p>
                    </div>
                    <div className="record-side">
                      <div className="score">
                        <b>{Math.round(listing.overall_score)}</b>
                        <span>종합 평가</span>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

async function loadPublicListings() {
  if (!hasSupabasePublicConfig()) {
    return [];
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("public_developer_listings")
      .select(
        "id, headline, developer_display_name, github_username, github_avatar_url, repository_full_name, repository_url, commit_sha, skills, overall_score, evaluation_summary, wallet_address, wallet_name, dojang_assurance_label, published_at",
      )
      .order("published_at", { ascending: false })
      .limit(50);

    if (error) {
      throw new Error(error.message);
    }

    return (data ?? []) as PublicDeveloperListing[];
  } catch {
    return [];
  }
}
