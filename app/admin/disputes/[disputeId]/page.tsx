import Link from "next/link";
import { notFound } from "next/navigation";
import { formatEther } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { disputeStatusLabel } from "@/packages/domain/labels";
import { isDisputeInsightResult } from "@/packages/evaluation/dispute-insight";
import { AdminDisputeResolutionClient } from "./AdminDisputeResolutionClient";
import { DisputeInsightButton } from "./DisputeInsightButton";
import { DisputeRedactionForm } from "./DisputeRedactionForm";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ disputeId: string }>;
};

const OPENER_LABELS: Record<string, string> = {
  sponsor: "후원사",
  developer: "개발자",
};

const EVIDENCE_TYPE_LABELS: Record<string, string> = {
  statement: "진술",
  github: "GitHub 기록",
  document: "문서",
  timeline: "시간 순서 정리",
  other: "기타",
};

const STATUS_BADGES: Record<string, string> = {
  open: "badge badge-risk",
  under_review: "badge badge-wait",
  resolved: "badge badge-chain",
};

export default async function AdminDisputePage({ params }: PageProps) {
  const { disputeId } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: administrator } = await supabase
    .from("users")
    .select("id")
    .eq("id", user.id)
    .eq("role", "admin")
    .maybeSingle();
  if (!administrator) notFound();

  const admin = createSupabaseAdminClient();
  // Same gate as the queue: an unsigned intent must not open a review surface
  // that can queue paid AI processing and a Safe resolution proposal.
  const { data, error } = await admin
    .from("disputes")
    .select(
      "id, status, opener_role, reason_code, statement, evidence_hash, opened_at, ai_summary, ai_provider, ai_model, ai_prompt_version, agreement_milestones!inner(id, title, milestone_index, amount_atomic, agreements!inner(id, onchain_agreement_id)), dispute_evidence(id, evidence_type, title, source_url, storage_path, is_redacted_for_ai, created_at), dispute_ai_redactions(id, source_evidence_id, title, evidence_type, redacted_text, content_sha256, created_at), case_actions(id, action_type, body, payload, created_at)",
    )
    .eq("id", disputeId)
    .eq("intent_status", "confirmed")
    .maybeSingle();
  if (error) {
    console.error("[admin-dispute] failed to load the dispute", error);
  }
  if (!data) notFound();
  const milestone = data.agreement_milestones as unknown as {
    id: string;
    title: string;
    milestone_index: number;
    amount_atomic: string;
    agreements: { id: string; onchain_agreement_id: string };
  };
  const evidence = (data.dispute_evidence ?? []) as Array<{
    id: string;
    evidence_type: string;
    title: string;
    source_url: string | null;
    storage_path: string | null;
    is_redacted_for_ai: boolean;
    created_at: string;
  }>;
  const redactions = (data.dispute_ai_redactions ?? []) as Array<{
    id: string;
    source_evidence_id: string | null;
    title: string;
    evidence_type: string;
    redacted_text: string;
    content_sha256: string;
    created_at: string;
  }>;
  const insight = isDisputeInsightResult(data.ai_summary)
    ? data.ai_summary
    : null;
  const signedEvidenceUrls = new Map<string, string>();
  await Promise.all(
    evidence.map(async (item) => {
      if (!item.storage_path) return;
      const { data: signed } = await admin.storage
        .from("dispute-evidence")
        .createSignedUrl(item.storage_path, 300);
      if (signed?.signedUrl) {
        signedEvidenceUrls.set(item.id, signed.signedUrl);
      }
    }),
  );
  const isResolved = data.status === "resolved";
  const redactionTitles = new Map(
    redactions.map((redaction) => [redaction.id, redaction.title]),
  );

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">관리자 · 분쟁</p>
            <h1>분쟁 검토</h1>
          </div>
          <p>
            {milestone.milestone_index + 1}단계 「{milestone.title}」에 걸린
            분쟁입니다. 증거를 읽고 이 단계 금액을 어떻게 배분할지 제안하세요.
          </p>
        </div>

        <div className="stack-lg">
          {isResolved ? (
            <div className="next-action">
              <div>
                <span>지금 할 일</span>
                <strong>정산 결과 확인</strong>
                <p>
                  Safe 서명이 모여 배분이 체인에 기록됐습니다. 이 화면에서 더
                  할 일은 없습니다.
                </p>
              </div>
              <Link className="link" href="/admin/disputes">
                분쟁 목록으로 돌아가기
              </Link>
            </div>
          ) : (
            <div className="next-action next-action-risk">
              <div>
                <span>지금 할 일</span>
                <strong>증거를 읽고 배분 제안하기</strong>
                <p>
                  검토가 끝날 때까지 이 단계의 금액은 묶여 있습니다.
                </p>
              </div>
              <Link className="link" href="#safe-resolution">
                배분 제안으로 이동
              </Link>
            </div>
          )}

          <div className="badge-row">
            <span className="badge badge-chain">체인에 제기 확정</span>
            <span
              className={STATUS_BADGES[data.status] ?? "badge badge-off"}
            >
              {disputeStatusLabel(data.status)}
            </span>
          </div>

          <dl className="facts">
            <div>
              <dt>이 단계 금액</dt>
              <dd>{formatEther(BigInt(milestone.amount_atomic))} ETH</dd>
            </div>
            <div>
              <dt>제기한 쪽</dt>
              <dd>
                {OPENER_LABELS[data.opener_role] ?? data.opener_role}
              </dd>
            </div>
            <div>
              <dt>제기 시각</dt>
              <dd>{formatDate(data.opened_at)}</dd>
            </div>
            <div>
              <dt>사유 코드</dt>
              <dd>{data.reason_code}</dd>
            </div>
            <div>
              <dt>증거 해시</dt>
              <dd>{data.evidence_hash}</dd>
            </div>
            <div>
              <dt>계약 번호</dt>
              <dd>{milestone.agreements.onchain_agreement_id}</dd>
            </div>
          </dl>

          <div>
            <div className="section-head">
              <h2>양측 주장</h2>
              <p>원본 파일과 링크는 사람만 봅니다.</p>
            </div>
            <div className="stack">
              <article className="evidence">
                <div className="evidence-head">
                  <span>
                    {OPENER_LABELS[data.opener_role] ?? data.opener_role} 진술
                  </span>
                  <time dateTime={data.opened_at}>
                    {formatDate(data.opened_at)}
                  </time>
                </div>
                <p className="preserve-lines">{data.statement}</p>
              </article>

              {evidence.map((item) => (
                <article className="evidence" key={item.id}>
                  <div className="evidence-head">
                    <span>{item.title}</span>
                    <time dateTime={item.created_at}>
                      {formatDate(item.created_at)}
                    </time>
                  </div>
                  <div className="badge-row">
                    <span className="badge badge-off">
                      {EVIDENCE_TYPE_LABELS[item.evidence_type] ??
                        item.evidence_type}
                    </span>
                    <span className="badge badge-off">
                      {item.is_redacted_for_ai
                        ? "가림 사본 만든 증거"
                        : "사람만 열람"}
                    </span>
                  </div>
                  {item.source_url ? (
                    <Link
                      className="link"
                      href={item.source_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      제출된 원본 링크 열기
                    </Link>
                  ) : null}
                  {signedEvidenceUrls.get(item.id) ? (
                    <Link
                      className="link"
                      href={signedEvidenceUrls.get(item.id) ?? "#"}
                      target="_blank"
                      rel="noreferrer"
                    >
                      비공개 파일 열기 (5분 뒤 만료)
                    </Link>
                  ) : null}
                </article>
              ))}

              {evidence.length === 0 ? (
                <div className="empty">
                  <h3>따로 올린 증거가 없습니다</h3>
                  <p>
                    위의 주장과 체인 기록만으로 판단해야 합니다. 필요하면
                    당사자에게 추가 자료를 요청하세요.
                  </p>
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <div className="section-head">
              <h2>참고 분석</h2>
              <p>개인정보를 지운 사본만 모델에 전달됩니다.</p>
            </div>
            <div className="stack">
              <div className="notice notice-plain">
                <strong>참고용입니다.</strong>
                <p>지급은 사람이 정하고 Safe가 실행합니다.</p>
              </div>

              <details className="disclosure">
                <summary>가림 처리</summary>
                <div className="disclosure-body">
                  <DisputeRedactionForm
                    disputeId={data.id}
                    evidence={evidence.map((item) => ({
                      id: item.id,
                      title: item.title,
                      evidenceType: item.evidence_type,
                    }))}
                  />
                  {redactions.map((redaction) => (
                    <article className="evidence" key={redaction.id}>
                      <div className="evidence-head">
                        <span>{redaction.title}</span>
                        <time dateTime={redaction.created_at}>
                          {formatDate(redaction.created_at)}
                        </time>
                      </div>
                      <div className="badge-row">
                        <span className="badge badge-off">
                          {EVIDENCE_TYPE_LABELS[redaction.evidence_type] ??
                            redaction.evidence_type}
                        </span>
                        <span className="badge badge-off">
                          {redaction.source_evidence_id
                            ? "제출 증거에서 옮김"
                            : "진술에서 직접 만듦"}
                        </span>
                      </div>
                      <p className="preserve-lines">
                        {redaction.redacted_text}
                      </p>
                      <dl className="facts">
                        <div>
                          <dt>본문 지문</dt>
                          <dd>{redaction.content_sha256}</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
                  {redactions.length === 0 ? (
                    <p className="field-hint">
                      아직 만든 가림 사본이 없습니다. 사본이 하나도 없으면
                      모델에 보낼 내용도 없습니다.
                    </p>
                  ) : null}
                </div>
              </details>

              <DisputeInsightButton disputeId={data.id} />

              {insight ? (
                <div className="panel">
                  <div className="panel-head">
                    <h3>가림 사본으로 만든 요약</h3>
                    <span className="badge badge-off">참고용</span>
                  </div>
                  <div className="prose">
                    <p>{insight.summary}</p>
                    <h3>증거로 확인된 사실</h3>
                  </div>
                  <ul className="bullets bullets-check">
                    {insight.facts.map((fact, index) => (
                      <li key={`fact-${index}`}>
                        {fact.statement}
                        {citedTitles(fact.evidenceIds, redactionTitles)
                          ? ` — 근거: ${citedTitles(
                              fact.evidenceIds,
                              redactionTitles,
                            )}`
                          : ""}
                      </li>
                    ))}
                  </ul>
                  <div className="prose">
                    <h3>더 확인해야 할 점</h3>
                  </div>
                  <ul className="bullets">
                    {insight.uncertainties.map((uncertainty, index) => (
                      <li key={`uncertainty-${index}`}>
                        {uncertainty.statement}
                        {citedTitles(
                          uncertainty.evidenceIds,
                          redactionTitles,
                        )
                          ? ` — 근거: ${citedTitles(
                              uncertainty.evidenceIds,
                              redactionTitles,
                            )}`
                          : ""}
                      </li>
                    ))}
                  </ul>
                  <dl className="facts">
                    <div>
                      <dt>사용한 모델</dt>
                      <dd>{insight.model}</dd>
                    </div>
                  </dl>
                </div>
              ) : null}
            </div>
          </div>

          <div id="safe-resolution">
            <div className="section-head">
              <h2>이 단계 금액 배분</h2>
              <p>
                여기서 만드는 것은 제안입니다. 실행은 Safe 서명이 모인 뒤에
                일어납니다.
              </p>
            </div>
            <AdminDisputeResolutionClient
              disputeId={data.id}
              milestoneAmountAtomic={milestone.amount_atomic}
            />
          </div>
        </div>
      </div>
    </main>
  );
}

function citedTitles(
  evidenceIds: string[],
  titles: Map<string, string>,
) {
  return evidenceIds
    .map((id) => titles.get(id))
    .filter((title): title is string => Boolean(title))
    .join(", ");
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
