import Link from "next/link";
import { notFound } from "next/navigation";
import { formatEther } from "viem";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ApplicationForm } from "./ApplicationForm";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ questId: string }>;
};

export default async function ChallengeDetailPage({ params }: PageProps) {
  const { questId } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: quest } = await supabase
    .from("challenge_quests")
    .select(
      "id, title, description, reward_amount, reward_currency, challenges(id, description, deadline_at, github_url, track), challenge_milestones(id, milestone_order, title, description, acceptance_criteria, amount_atomic, due_at)",
    )
    .eq("id", questId)
    .maybeSingle();
  if (!quest) notFound();
  // Same reason as the list: RLS hides an unfunded quest from third parties but
  // not from the sponsor who created it, and this page badges it 예치 확인됨 and
  // renders a live application form. Confirm the deposit rather than assert it.
  const { data: fundedAgreement } = await supabase
    .from("agreements")
    .select("id")
    .eq("challenge_quest_id", questId)
    .not("funded_at", "is", null)
    .in("state", [
      "funded_unassigned",
      "assigned",
      "active",
      "completed",
      "refundable",
      "refunded",
    ])
    .maybeSingle();
  if (!fundedAgreement) notFound();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const challenge = quest.challenges as unknown as {
    id: string;
    description: string;
    deadline_at: string;
    github_url: string | null;
    track: string | null;
  };
  const milestones = (quest.challenge_milestones ?? []) as Array<{
    id: string;
    milestone_order: number;
    title: string;
    description: string | null;
    acceptance_criteria: string | null;
    amount_atomic: string | null;
    due_at: string | null;
  }>;

  return (
    <main>
      <div className="page page-narrow section-shell">
        <p className="eyebrow">퀘스트</p>
        <div className="page-head">
          <h1>{quest.title}</h1>
          <p>{quest.description}</p>
        </div>

        <div className="stack-lg">
          <section>
            <div className="section-head">
              <h2>모집 조건</h2>
            </div>
            <div className="stack">
              <div className="badge-row">
                <span className="badge badge-chain">예치 확인됨</span>
              </div>
              <dl className="desc-list">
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
                {challenge.github_url ? (
                  <div>
                    <dt>대상 저장소</dt>
                    <dd>
                      <Link
                        className="link"
                        href={challenge.github_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        GitHub에서 열기
                      </Link>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </div>
          </section>

          <section>
            <div className="section-head">
              <h2>단계와 완료 조건</h2>
            </div>
            {milestones.length === 0 ? (
              <div className="empty">
                <h3>단계가 아직 없습니다</h3>
                <p>후원사가 단계를 확정하면 여기에 올라옵니다.</p>
              </div>
            ) : (
              <div className="milestones">
                {milestones
                  .sort(
                    (left, right) => left.milestone_order - right.milestone_order,
                  )
                  .map((milestone) => (
                    <div className="milestone" key={milestone.id}>
                      <span className="milestone-no">
                        {milestone.milestone_order}
                      </span>
                      <div>
                        <div className="milestone-title">{milestone.title}</div>
                        {milestone.description ? (
                          <p className="milestone-meta">
                            {milestone.description}
                          </p>
                        ) : null}
                        {/* 지원자가 무엇을 해야 돈이 나오는지 알아야 지원할 수
                            있다. 후원사가 계약을 만들 때 단계마다 입력한 값이다. */}
                        <p className="milestone-meta preserve-lines">
                          완료 조건 ·{" "}
                          {milestone.acceptance_criteria ?? "아직 없습니다"}
                        </p>
                      </div>
                      <div className="record-side">
                        <span className="milestone-amount">
                          {milestone.amount_atomic
                            ? `${formatEther(BigInt(milestone.amount_atomic))} ETH`
                            : "금액 미정"}
                        </span>
                        {milestone.due_at ? (
                          <span className="milestone-meta">
                            {formatDay(milestone.due_at)}까지 제출
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </section>

          <section>
            <div className="section-head">
              <h2>지원서</h2>
              <p>
                지원 내용은 후원사에게만 보입니다. 선정되면 지갑으로 수락하게
                됩니다.
              </p>
            </div>
            {user ? (
              <ApplicationForm challengeQuestId={quest.id} />
            ) : (
              <div className="empty">
                <h3>로그인해야 지원서를 쓸 수 있습니다</h3>
                <p>
                  대학생 자격과 지갑 확인을 마친 개발자가 지원할 수 있습니다.
                </p>
                <Link className="button" href="/developer/github">
                  로그인하고 GitHub 연결
                </Link>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Seoul",
  }).format(new Date(value));
}

function formatDay(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeZone: "Asia/Seoul",
  }).format(new Date(value));
}
