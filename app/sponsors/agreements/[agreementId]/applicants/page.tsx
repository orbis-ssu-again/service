import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TestnetNotice } from "@/app/components/TestnetNotice";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadSponsorForUser } from "@/packages/auth/sponsor";
import { agreementStateLabel, nextAction } from "@/packages/domain/labels";
import { ApplicantSelectionClient } from "./ApplicantSelectionClient";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ agreementId: string }>;
};

type ApplicationRow = {
  id: string;
  developer_id: string;
  proposal: string;
  schedule: string;
  status: string;
  submitted_at: string;
  developers: {
    display_name: string;
    reputation: number;
  } | null;
  wallets: {
    address: string;
  } | null;
};

type PublishedEvidenceRow = {
  id: string;
  developer_id: string;
  repository_full_name: string;
  commit_sha: string;
  wallet_name: string | null;
  dojang_assurance_label: "testnet_faucet" | "upbit_korea";
  evaluation_results: {
    overall_score: number | string;
    summary: string;
    evaluation_jobs: {
      model: string;
      prompt_version: string;
    } | null;
  } | null;
};

export default async function SponsorApplicantsPage({ params }: PageProps) {
  const { agreementId } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/developer/github");

  const { data: authorized } = await supabase
    .from("agreements")
    .select("id, sponsor_id, challenge_quest_id, state")
    .eq("id", agreementId)
    .eq("source_type", "open_rfp")
    .maybeSingle();
  if (!authorized?.challenge_quest_id) notFound();
  // Same ownership check as before, but sponsors.user_id is not readable by the
  // anon-key client; see packages/auth/sponsor.ts. The agreements read above
  // remains the RLS-backed authorization gate.
  const { sponsor } = await loadSponsorForUser(user.id);
  if (!sponsor || sponsor.id !== authorized.sponsor_id) notFound();

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("quest_applications")
    .select(
      "id, developer_id, proposal, schedule, status, submitted_at, developers(display_name, reputation), wallets!quest_applications_developer_wallet_id_fkey(address)",
    )
    .eq("challenge_quest_id", authorized.challenge_quest_id)
    .in("status", ["submitted", "shortlisted", "selected"])
    .order("submitted_at", { ascending: true });
  const applications = (data ?? []) as unknown as ApplicationRow[];
  const developerIds = applications.map(
    (application) => application.developer_id,
  );
  const { data: publishedEvidenceData, error: publishedEvidenceError } =
    developerIds.length
      ? await admin
          .from("developer_listings")
          .select(
            [
              "id",
              "developer_id",
              "repository_full_name",
              "commit_sha",
              "wallet_name",
              "dojang_assurance_label",
              "evaluation_results!developer_listings_evaluation_result_id_fkey(overall_score, summary, evaluation_jobs!inner(model, prompt_version))",
            ].join(", "),
          )
          .in("developer_id", developerIds)
          .eq("status", "published")
      : { data: [], error: null };
  if (publishedEvidenceError) {
    console.error(
      "[sponsor-applicants] failed to load published developer evidence",
      publishedEvidenceError,
    );
  }
  const publishedEvidence = (publishedEvidenceData ??
    []) as unknown as PublishedEvidenceRow[];
  const canSelect = authorized.state === "funded_unassigned";

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head page-head-row">
          <div className="stack">
            <div>
              <p className="eyebrow">지원자 선정</p>
              <h1>한 명을 고릅니다</h1>
            </div>
            <div className="badge-row">
              <span className={stateBadgeClassName(authorized.state)}>
                {agreementStateLabel(authorized.state)}
              </span>
            </div>
          </div>
          <Link
            className="button button-secondary"
            href={`/agreements/${agreementId}`}
          >
            계약 화면 열기
          </Link>
        </div>

        <div className="stack-lg">
          <div
            className={canSelect ? "next-action" : "next-action next-action-wait"}
          >
            <div>
              <span>{canSelect ? "지금 할 일" : "기다리는 중"}</span>
              <strong>{nextAction("sponsor", authorized.state, null)}</strong>
              <p>
                {canSelect
                  ? "선정하면 해당 지갑으로 계약이 전달되고, 개발자가 수락하면 시작됩니다."
                  : "예치가 확정된 뒤에 지원자를 선정할 수 있습니다."}
              </p>
            </div>
          </div>

          {canSelect ? (
            <p className="notice">
              선정한 사실은 체인에 남습니다. 개발자가 거절하거나 수락 마감이
              지나면 다시 선정할 수 있습니다.
            </p>
          ) : null}

          <TestnetNotice />

          <section className="stack">
            <div className="section-head">
              <h2>받은 지원서 {applications.length}건</h2>
              <p>공개된 평가는 참고이고, 선정은 후원사가 합니다.</p>
            </div>

            {applications.length ? (
              <ul className="record-list">
                {applications.map((application) => {
                  const evidence = publishedEvidence.find(
                    (candidate) =>
                      candidate.developer_id === application.developer_id,
                  );
                  const score = evidence?.evaluation_results
                    ? Math.round(
                        Number(evidence.evaluation_results.overall_score ?? 0),
                      )
                    : null;

                  return (
                    <li className="record" key={application.id}>
                      <div className="record-main">
                        <h3 className="record-title">
                          {application.developers?.display_name ?? "이름 없음"}
                        </h3>
                        <p className="record-meta">
                          {formatDate(application.submitted_at)} 지원 · 평판{" "}
                          {application.developers?.reputation ?? 0}
                        </p>

                        <details className="disclosure">
                          <summary>지원서 읽기</summary>
                          <div className="disclosure-body">
                            <div className="evidence">
                              <div className="evidence-head">
                                <span>제안 내용</span>
                                <time dateTime={application.submitted_at}>
                                  {formatDate(application.submitted_at)}
                                </time>
                              </div>
                              <p className="preserve-lines">
                                {application.proposal}
                              </p>
                            </div>
                            <div className="evidence">
                              <div className="evidence-head">
                                <span>진행 계획</span>
                              </div>
                              <p className="preserve-lines">
                                {application.schedule}
                              </p>
                            </div>
                            <dl className="facts">
                              <div>
                                <dt>받을 지갑</dt>
                                <dd>
                                  <span className="addr">
                                    <code>
                                      {application.wallets?.address ??
                                        "아직 없습니다"}
                                    </code>
                                  </span>
                                </dd>
                              </div>
                            </dl>
                          </div>
                        </details>

                        {evidence ? (
                          <details className="disclosure">
                            <summary>공개 저장소 근거 보기</summary>
                            <div className="disclosure-body">
                              <div className="badge-row">
                                <span className="badge badge-off">
                                  고정 커밋 평가
                                </span>
                                <span
                                  className={
                                    evidence.dojang_assurance_label ===
                                    "upbit_korea"
                                      ? "badge badge-ok"
                                      : "badge badge-wait"
                                  }
                                >
                                  {evidence.dojang_assurance_label ===
                                  "upbit_korea"
                                    ? "신원확인된 지갑"
                                    : "테스트 지갑 확인됨"}
                                </span>
                              </div>
                              <p className="field-hint">
                                {evidence.evaluation_results?.summary}
                              </p>
                              <dl className="facts">
                                <div>
                                  <dt>종합 평가</dt>
                                  <dd>
                                    {score !== null
                                      ? `${score}점`
                                      : "아직 없습니다"}
                                  </dd>
                                </div>
                                <div>
                                  <dt>고정 커밋</dt>
                                  <dd>
                                    {evidence.repository_full_name} ·{" "}
                                    <code>{shortHash(evidence.commit_sha)}</code>
                                  </dd>
                                </div>
                                <div>
                                  <dt>up.id</dt>
                                  <dd>
                                    {evidence.wallet_name ?? "아직 없습니다"}
                                  </dd>
                                </div>
                                <div>
                                  <dt>지갑 확인</dt>
                                  <dd>
                                    {evidence.dojang_assurance_label ===
                                    "upbit_korea"
                                      ? "신원확인된 지갑입니다. 대학생 자격 검증과는 별개입니다."
                                      : "테스트넷 Faucet 확인입니다. 실제 신원 확인이 아니며 대학생 자격과도 별개입니다."}
                                  </dd>
                                </div>
                                <div>
                                  <dt>평가 버전</dt>
                                  <dd>
                                    {evidence.evaluation_results
                                      ?.evaluation_jobs?.prompt_version ??
                                      "아직 없습니다"}
                                  </dd>
                                </div>
                              </dl>
                              <p className="field-hint">
                                지원서가 아니라 고정 커밋을 근거로 정리한 참고
                                점수입니다.
                              </p>
                              <Link
                                className="link"
                                href={`/developers/${evidence.id}`}
                              >
                                평가 근거 보기
                              </Link>
                            </div>
                          </details>
                        ) : (
                          <p className="record-meta">
                            공개한 평가 근거가 아직 없습니다. 지원서 내용만으로
                            판단해야 합니다.
                          </p>
                        )}

                        {canSelect ? (
                          <ApplicantSelectionClient
                            agreementId={agreementId}
                            applicationId={application.id}
                          />
                        ) : null}
                      </div>
                      <div className="record-side">
                        <span
                          className={applicationBadgeClassName(
                            application.status,
                          )}
                        >
                          {applicationStatusLabel(application.status)}
                        </span>
                        {score !== null ? (
                          <span className="record-amount">{score}점</span>
                        ) : (
                          <span className="badge badge-off">근거 아직 없음</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="empty">
                <h3>아직 들어온 지원서가 없습니다</h3>
                <p>
                  선정 마감까지 기다리거나, 개발자를 골라 직접 제안할 수
                  있습니다.
                </p>
                <Link className="link" href="/developers">
                  개발자 둘러보기
                </Link>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

/**
 * 실선 배지는 온체인에서 확정된 상태, 점선 배지는 아직 확정되지 않은 상태다.
 */
function stateBadgeClassName(state: string) {
  if (state === "completed") return "badge badge-ok";
  if (["refundable", "refunded", "failed"].includes(state)) {
    return "badge badge-risk";
  }
  if (["funded_unassigned", "assigned", "active"].includes(state)) {
    return "badge badge-chain";
  }
  return "badge badge-wait";
}

/**
 * 지원 상태는 아직 온체인에 없는 오프체인 기록이라 점선 배지로 둔다. 선정만
 * 온체인 배정으로 이어지므로 실선이다.
 */
function applicationBadgeClassName(status: string) {
  if (status === "selected") return "badge badge-ok";
  if (status === "shortlisted") return "badge badge-wait";
  return "badge badge-off";
}

function applicationStatusLabel(status: string) {
  if (status === "selected") return "선정됨";
  if (status === "shortlisted") return "후보로 둠";
  if (status === "submitted") return "지원 접수";
  return status;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("ko-KR");
}

function shortHash(value: string) {
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}
