import Link from "next/link";
import { notFound } from "next/navigation";
import { formatEther } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { disputeStatusLabel } from "@/packages/domain/labels";

export const dynamic = "force-dynamic";

const OPENER_LABELS: Record<string, string> = {
  sponsor: "후원사",
  developer: "개발자",
};

const STATUS_BADGES: Record<string, string> = {
  open: "badge badge-risk",
  under_review: "badge badge-wait",
  resolved: "badge badge-chain",
};

export default async function AdminDisputesPage() {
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
  // A disputes row exists from the moment a party prepares the wallet intent, and
  // status defaults to 'open'. Without this filter an unsigned -- or abandoned --
  // intent renders to operators as a real case. Only an on-chain confirmed
  // DisputeOpened makes the dispute authoritative.
  const { data, error } = await admin
    .from("disputes")
    .select(
      "id, status, opener_role, reason_code, opened_at, agreement_milestones(title, amount_atomic)",
    )
    .eq("intent_status", "confirmed")
    .order("opened_at", { ascending: true })
    .limit(100);
  if (error) {
    console.error("[admin-disputes] failed to load the dispute queue", error);
  }

  const disputes = data ?? [];
  const waiting = disputes.filter(
    (dispute) => dispute.status !== "resolved",
  );

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">관리자 · 분쟁</p>
            <h1>사람이 판단해야 할 분쟁</h1>
          </div>
          <p>
            체인에서 분쟁 제기가 확정된 건만 올라옵니다. 지갑 서명을 하지 않은
            준비 상태는 사건으로 세지 않습니다.
          </p>
        </div>

        <div className="stack-lg">
          {error ? (
            <div className="notice notice-risk">
              <strong>분쟁 목록을 불러오지 못했습니다.</strong>
              <p>
                아래가 비어 있어도 사건이 없다는 뜻은 아닙니다. 화면을 새로
                고치거나 서버 기록을 확인하세요.
              </p>
            </div>
          ) : null}

          {waiting.length > 0 ? (
            <div className="next-action next-action-risk">
              <div>
                <span>지금 할 일</span>
                <strong>분쟁 {waiting.length}건 검토</strong>
                <p>
                  검토가 끝날 때까지 해당 단계의 금액은 묶여 있습니다. 가장
                  먼저 제기된 건부터 봅니다.
                </p>
              </div>
              <Link className="button" href={`/admin/disputes/${waiting[0].id}`}>
                가장 오래된 분쟁 열기
              </Link>
            </div>
          ) : null}

          {disputes.length === 0 ? (
            // When the query failed the notice above already says so. Showing
            // "분쟁이 없습니다" underneath it would contradict that notice.
            error ? null : (
              <div className="empty">
                <h2>검토를 기다리는 분쟁이 없습니다</h2>
                <p>
                  후원사나 개발자가 분쟁을 제기하고 그 트랜잭션이 블록에
                  확정되면 이 화면에 줄이 생깁니다.
                </p>
                <Link className="link" href="/admin">
                  다른 검토 대기열 보기
                </Link>
              </div>
            )
          ) : (
            <div className="record-list">
              {disputes.map((dispute) => {
                const milestone = dispute.agreement_milestones as unknown as {
                  title: string;
                  amount_atomic: string | null;
                } | null;
                return (
                  <Link
                    className="record"
                    href={`/admin/disputes/${dispute.id}`}
                    key={dispute.id}
                  >
                    <div className="record-main">
                      <h2 className="record-title">
                        {milestone?.title ?? "단계 제목 없음"}
                      </h2>
                      <p className="record-meta">
                        {OPENER_LABELS[dispute.opener_role] ??
                          dispute.opener_role}{" "}
                        제기 · {formatDate(dispute.opened_at)} · 사유 코드{" "}
                        {dispute.reason_code}
                      </p>
                      <div className="badge-row">
                        <span className="badge badge-chain">
                          체인에 제기 확정
                        </span>
                        <span
                          className={
                            STATUS_BADGES[dispute.status] ?? "badge badge-off"
                          }
                        >
                          {disputeStatusLabel(dispute.status)}
                        </span>
                      </div>
                    </div>
                    <div className="record-side">
                      <span className="record-amount">
                        {milestone?.amount_atomic
                          ? `${formatEther(BigInt(milestone.amount_atomic))} ETH`
                          : "금액 기록 없음"}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
