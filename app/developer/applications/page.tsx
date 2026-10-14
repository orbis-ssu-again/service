import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ApplicationWithdrawButton } from "./ApplicationWithdrawButton";

export const dynamic = "force-dynamic";

// 지원 상태는 아직 labels.ts에 없어 개발자 홈과 같은 문구를 그대로 쓴다.
const APPLICATION_STATUS_LABELS: Record<string, string> = {
  submitted: "검토 대기",
  shortlisted: "후보 선정",
  selected: "선정됨",
  rejected: "미선정",
  withdrawn: "철회함",
};

const APPLICATION_NEXT_LINES: Record<string, string> = {
  submitted: "후원사 검토를 기다리는 중",
  shortlisted: "후원사 최종 선정을 기다리는 중",
  selected: "계약 수락 진행",
  rejected: "다른 퀘스트 살펴보기",
  withdrawn: "철회한 지원",
};

/** 실선 배지는 확정된 결과, 점선 배지는 아직 확정되지 않은 상태다. */
function statusBadgeClassName(status: string) {
  if (status === "selected") return "badge badge-ok";
  if (status === "rejected") return "badge badge-risk";
  if (status === "withdrawn") return "badge badge-off";
  return "badge badge-wait";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(
    new Date(value),
  );
}

export default async function DeveloperApplicationsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/developer/github");
  const { data: developer } = await supabase
    .from("developers")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!developer) redirect("/developer/github");
  const { data } = await supabase
    .from("quest_applications")
    .select(
      "id, status, proposal, schedule, submitted_at, challenge_quests(id, title)",
    )
    .eq("developer_id", developer.id)
    .order("submitted_at", { ascending: false });
  const applications = data ?? [];

  return (
    <main>
      <div className="page section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">낸 지원서</p>
            <h1>보낸 지원서와 지금 상태</h1>
            <p>
              지원 내용은 후원사에게만 보입니다. 검토 결과는 이 목록에
              나타납니다.
            </p>
          </div>
        </div>

        <div className="stack-lg">
          {applications.length ? (
            <>
              <ul className="record-list">
                {applications.map((application) => {
                  const quest = application.challenge_quests as unknown as {
                    id: string;
                    title: string;
                  } | null;
                  const schedule = application.schedule as string | null;
                  return (
                    <li className="record" key={application.id}>
                      <div className="record-main">
                        <h2 className="record-title">
                          {quest?.title ?? "퀘스트 지원"}
                        </h2>
                        <p className="record-meta">
                          다음 ·{" "}
                          <strong>
                            {APPLICATION_NEXT_LINES[application.status] ??
                              "지원 상태 확인"}
                          </strong>
                        </p>
                        <p className="record-meta">
                          {formatDate(application.submitted_at)} 지원
                        </p>
                        <details className="disclosure">
                          <summary>내가 보낸 지원서</summary>
                          <div className="disclosure-body">
                            <dl className="desc-list">
                              <div>
                                <dt>제안</dt>
                                <dd className="preserve-lines">
                                  {application.proposal}
                                </dd>
                              </div>
                              {schedule ? (
                                <div>
                                  <dt>일정과 연락</dt>
                                  <dd className="preserve-lines">{schedule}</dd>
                                </div>
                              ) : null}
                            </dl>
                          </div>
                        </details>
                      </div>
                      <div className="record-side">
                        <span
                          className={statusBadgeClassName(application.status)}
                        >
                          {APPLICATION_STATUS_LABELS[application.status] ??
                            application.status}
                        </span>
                        {quest ? (
                          <Link
                            className="link"
                            href={`/challenges/${quest.id}`}
                          >
                            조건 보기
                          </Link>
                        ) : null}
                        {application.status === "submitted" ? (
                          <ApplicationWithdrawButton
                            applicationId={application.id}
                          />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>

              <Link className="link" href="/challenges">
                예치 확인된 퀘스트 더 보기
              </Link>
            </>
          ) : (
            <div className="empty">
              <h2>아직 보낸 지원서가 없습니다</h2>
              <p>
                예치가 끝난 퀘스트에 지원하면 여기에서 상태를 따라갈 수
                있습니다.
              </p>
              <Link className="button" href="/challenges">
                예치 확인된 퀘스트 보기
              </Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
