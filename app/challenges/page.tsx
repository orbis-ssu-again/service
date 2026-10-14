import Link from "next/link";
import { hasSupabasePublicConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = {
  title: "퀘스트",
  description:
    "후원금이 실제로 예치된 것만 공개합니다. 지원 내용과 선정 결과는 계약 당사자에게만 보입니다.",
};

export const dynamic = "force-dynamic";

type ChallengeRow = {
  id: string;
  title: string;
  description: string;
  deadline_at: string;
  track: string | null;
  github_url: string | null;
  challenge_quests: Array<{
    id: string;
    title: string;
    description: string;
    reward_amount: number | string | null;
    reward_currency: string;
  }>;
};

export default async function ChallengesPage() {
  const isConfigured = hasSupabasePublicConfig();
  const liveChallenges = await loadFundedChallenges();
  const openQuests = liveChallenges.flatMap((challenge) =>
    challenge.challenge_quests.map((quest) => ({ challenge, quest })),
  );

  return (
    <main>
      <div className="page section-shell">
        <p className="eyebrow">예치 확인됨</p>
        <div className="page-head">
          <h1>예치가 끝난 퀘스트만 올립니다</h1>
          <p>
            후원금이 실제로 예치된 것만 공개합니다. 지원 내용과 선정 결과는
            계약 당사자에게만 보입니다.
          </p>
        </div>

        <section>
          <div className="section-head">
            <h2>예치 확인된 퀘스트 {openQuests.length}건</h2>
          </div>

          {!isConfigured ? (
            <div className="empty">
              <h3>공개 데이터가 연결되지 않았습니다</h3>
              <p>예시 데이터를 대신 보여주지 않습니다.</p>
            </div>
          ) : openQuests.length === 0 ? (
            <div className="empty">
              <h3>예치가 끝난 퀘스트가 없습니다</h3>
              <p>후원사가 예치를 마치면 여기에 올라옵니다.</p>
              <Link className="link" href="/developers">
                공개 프로필 보기
              </Link>
            </div>
          ) : (
            <div className="card-grid">
              {openQuests.map(({ challenge, quest }) => (
                <article className="panel stack" key={quest.id}>
                  <div className="badge-row">
                    <span className="badge badge-chain">예치 확인됨</span>
                  </div>
                  <div>
                    <h3 className="panel-title">{quest.title}</h3>
                    <div className="prose">
                      <p>{quest.description}</p>
                    </div>
                  </div>
                  <dl className="facts">
                    <div>
                      <dt>전체 후원금</dt>
                      <dd>
                        {quest.reward_amount === null
                          ? "아직 없습니다"
                          : `${quest.reward_amount} ${quest.reward_currency}`}
                      </dd>
                    </div>
                    <div>
                      <dt>선정 마감</dt>
                      <dd>{formatDate(challenge.deadline_at)}</dd>
                    </div>
                  </dl>
                  <Link className="link" href={`/challenges/${quest.id}`}>
                    조건 보기
                  </Link>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

async function loadFundedChallenges() {
  if (!hasSupabasePublicConfig()) return [];
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("challenges")
      .select(
        "id, title, description, deadline_at, track, github_url, challenge_quests(id, title, description, reward_amount, reward_currency)",
      )
      .order("deadline_at", { ascending: true });
    if (error) throw new Error(error.message);
    const challenges = (data ?? []) as ChallengeRow[];
    if (challenges.length === 0) return [];

    // The "예치 확인됨" claim on this page must not rest on RLS alone. The
    // is_funded_public_challenge policy hides unfunded quests from third
    // parties, but `Sponsors read own challenges` lets the creating sponsor see
    // their own draft -- and between saving a quest and confirming the deposit
    // there is a real window where one exists. Without this the sponsor's own
    // browser shows an unfunded quest badged as funded, with a live application
    // form, which is exactly the claim this page is making.
    const questIds = challenges.flatMap((challenge) =>
      challenge.challenge_quests.map((quest) => quest.id),
    );
    const { data: fundedRows } = await supabase
      .from("agreements")
      .select("challenge_quest_id")
      .in("challenge_quest_id", questIds)
      .not("funded_at", "is", null)
      .in("state", [
        "funded_unassigned",
        "assigned",
        "active",
        "completed",
        "refundable",
        "refunded",
      ]);
    const funded = new Set(
      (fundedRows ?? []).map(
        (row) => (row as { challenge_quest_id: string }).challenge_quest_id,
      ),
    );

    return challenges
      .map((challenge) => ({
        ...challenge,
        challenge_quests: challenge.challenge_quests.filter((quest) =>
          funded.has(quest.id),
        ),
      }))
      .filter((challenge) => challenge.challenge_quests.length > 0);
  } catch {
    return [];
  }
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeZone: "Asia/Seoul",
  }).format(new Date(value));
}
