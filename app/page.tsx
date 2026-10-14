import Link from "next/link";
import { hasSupabasePublicConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const flow = [
  {
    number: "01",
    title: "기여 확인",
    description: "공개 저장소의 커밋 하나를 고정해 근거와 함께 평가받습니다",
  },
  {
    number: "02",
    title: "연결",
    description: "후원사가 후원금을 먼저 예치한 뒤 개발자를 만납니다",
  },
  {
    number: "03",
    title: "수행",
    description: "앞 단계부터 차례로, 단계마다 결과와 근거를 제출합니다",
  },
  {
    number: "04",
    title: "검토",
    description: "후원사가 합의한 완료 조건으로 승인하거나 수정을 요청합니다",
  },
  {
    number: "05",
    title: "지급",
    description: "승인된 금액이 쌓이면 개발자가 직접 출금합니다",
  },
];

export default async function Home() {
  const isConfigured = hasSupabasePublicConfig();
  const [questCount, developerCount] = await Promise.all([
    loadPublicQuestCount(),
    loadPublicDeveloperCount(),
  ]);

  return (
    <main>
      <section className="hero section-shell">
        <div className="eyebrow">단계별 오픈소스 후원</div>
        <h1>
          코드로 증명하고,
          <br />
          성과로 후원받습니다
        </h1>
        <p>
          공개 저장소에 남긴 기여를 근거로 개발자를 찾고, 합의한 단계가 끝날
          때마다 후원금이 풀립니다. 조건과 지급 기록은 GIWA에 남아 누구나 확인할
          수 있습니다.
        </p>
        <div className="button-row">
          <Link className="button" href="/challenges">
            개발자로 시작
          </Link>
          <Link className="button button-secondary" href="/sponsors">
            후원사로 시작
          </Link>
        </div>
      </section>

      <div className="section-shell stack-lg">
        {isConfigured ? (
          <dl className="metrics">
            <div className="metric">
              <dt>예치된 퀘스트</dt>
              <dd>
                {questCount}
                <small>후원금이 실제로 예치된 공개 모집</small>
              </dd>
            </div>
            <div className="metric">
              <dt>공개된 개발자</dt>
              <dd>
                {developerCount}
                <small>자격과 공개 동의를 거친 프로필</small>
              </dd>
            </div>
          </dl>
        ) : (
          <div className="empty">
            <h2>공개 데이터가 연결되지 않았습니다</h2>
            <p>
              예치된 퀘스트와 공개된 개발자 수는 실제 데이터가 연결된 뒤에 보여
              드립니다.
            </p>
          </div>
        )}

        <section id="how-it-works">
          <div className="section-head">
            <h2>다섯 단계로 끝납니다</h2>
          </div>
          <div className="flow-rail">
            {flow.map((step) => (
              <div className="flow-step" key={step.number}>
                <span>{step.number}</span>
                <strong>{step.title}</strong>
                <p>{step.description}</p>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="section-head">
            <h2>어느 쪽으로 오셨나요</h2>
          </div>
          <div className="card-grid card-grid-2">
            <article className="panel stack">
              <h3 className="panel-title">개발자</h3>
              <div className="prose">
                <p>실력을 근거로 남기고, 생활을 이어 갑니다</p>
              </div>
              <ul className="bullets bullets-check">
                <li>공개 저장소 기여 평가</li>
                <li>공개 모집 지원과 직접 제안</li>
                <li>승인된 금액 직접 출금</li>
              </ul>
              <Link className="link" href="/challenges">
                퀘스트 보기
              </Link>
            </article>

            <article className="panel stack">
              <h3 className="panel-title">후원사</h3>
              <div className="prose">
                <p>필요한 작업을 맡기고, 사람을 함께 키웁니다</p>
              </div>
              <ul className="bullets bullets-check">
                <li>근거를 보고 개발자 선택</li>
                <li>단계와 금액 직접 설계</li>
                <li>승인한 만큼만 지급</li>
              </ul>
              <Link className="link" href="/developers">
                공개 프로필 보기
              </Link>
            </article>
          </div>
        </section>
      </div>
    </main>
  );
}

type ChallengeQuestCountRow = {
  challenge_quests: Array<{ id: string }> | null;
};

async function loadPublicQuestCount() {
  if (!hasSupabasePublicConfig()) return 0;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("challenges")
      .select("id, challenge_quests(id)");
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as ChallengeQuestCountRow[];
    return rows.reduce(
      (total, row) => total + (row.challenge_quests?.length ?? 0),
      0,
    );
  } catch {
    return 0;
  }
}

async function loadPublicDeveloperCount() {
  if (!hasSupabasePublicConfig()) return 0;
  try {
    const supabase = await createSupabaseServerClient();
    const { count, error } = await supabase
      .from("public_developer_listings")
      .select("id", { count: "exact", head: true });
    if (error) throw new Error(error.message);
    return count ?? 0;
  } catch {
    return 0;
  }
}
