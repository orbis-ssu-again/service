import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireDeveloperSession } from "@/packages/auth/guards";
import { EligibilitySubmissionForm } from "./EligibilitySubmissionForm";

export const dynamic = "force-dynamic";

export default async function DeveloperEligibilityPage() {
  const session = await requireDeveloperSession("/developer/eligibility");

  const supabase = await createSupabaseServerClient();
  const { data: developer } = await supabase
    .from("developers")
    .select("id")
    .eq("user_id", session.userId)
    .maybeSingle();
  const [{ data: policy }, { data: eligibilityRows }] = await Promise.all([
    supabase
      .from("eligibility_policies")
      .select("id, version")
      .eq("is_active", true)
      .single(),
    developer
      ? supabase
          .from("developer_eligibility")
          .select(
            "id, status, university_name, eligibility_kind, eligible_until, created_at",
          )
          .eq("developer_id", developer.id)
          .order("created_at", { ascending: false })
          .limit(5)
      : Promise.resolve({ data: [] }),
  ]);
  const current = eligibilityRows?.[0] ?? null;
  const disabled =
    !developer ||
    !policy ||
    current?.status === "pending" ||
    (current?.status === "verified" &&
      isFutureEligibility(current.eligible_until));

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">대학생 자격</p>
            <h1>대학생 자격을 확인합니다</h1>
            <p>재학 중이거나 졸업 후 1년 이내면 참여할 수 있습니다.</p>
          </div>
        </div>

        <div className="stack-lg">
          {current ? (
            <div className="stack">
              <div className="panel">
                <div className="panel-head">
                  <h2>최근 신청</h2>
                  <span className={statusBadgeClass(current.status)}>
                    {statusLabel(current.status)}
                  </span>
                </div>
                <dl className="desc-list">
                  <div>
                    <dt>학교</dt>
                    <dd>{current.university_name}</dd>
                  </div>
                  <div>
                    <dt>자격 유형</dt>
                    <dd>
                      {current.eligibility_kind === "student"
                        ? "재학생"
                        : "최근 졸업생"}
                    </dd>
                  </div>
                  <div>
                    <dt>신청일</dt>
                    <dd>{formatDate(current.created_at)}</dd>
                  </div>
                  {current.eligible_until ? (
                    <div>
                      <dt>유효 기간</dt>
                      <dd>{formatDate(current.eligible_until)}까지</dd>
                    </div>
                  ) : null}
                </dl>
              </div>

              {current.status === "pending" ? (
                <div className="next-action next-action-wait">
                  <div>
                    <span>지금 상태</span>
                    <strong>관리자 검토 대기</strong>
                    <p>검토가 끝나면 이 화면에 결과가 표시됩니다.</p>
                  </div>
                </div>
              ) : current.status === "verified" &&
                isFutureEligibility(current.eligible_until) ? (
                <div className="next-action">
                  <div>
                    <span>지금 할 일</span>
                    <strong>평가받을 커밋 고르기</strong>
                    <p>대학생 자격이 확인됐습니다.</p>
                  </div>
                  <Link className="link" href="/developer/github">
                    기여 평가로 이동
                  </Link>
                </div>
              ) : (
                <div className="next-action">
                  <div>
                    <span>지금 할 일</span>
                    <strong>증빙 다시 제출</strong>
                    <p>아래 서식에서 새 증빙을 올리면 다시 검토합니다.</p>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {developer && policy ? (
            <div className="stack">
              <EligibilitySubmissionForm
                userId={session.userId}
                developerId={developer.id}
                policyId={policy.id}
                disabled={disabled}
              />
              <p className="form-hint">
                지금 적용되는 자격 정책 버전은 {policy.version}입니다.
              </p>
            </div>
          ) : (
            <div className="notice">
              <strong>지금은 자격 신청을 받을 수 없습니다.</strong>
              <p>적용 중인 자격 정책이 없습니다.</p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function statusLabel(status: string) {
  if (status === "verified") return "자격 확인 완료";
  if (status === "rejected") return "반려됨";
  if (status === "expired") return "유효 기간 만료";
  return "관리자 검토 중";
}

function statusBadgeClass(status: string) {
  if (status === "verified") return "badge badge-ok";
  if (status === "rejected") return "badge badge-risk";
  return "badge badge-wait";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(
    new Date(value),
  );
}

function isFutureEligibility(value: string) {
  return new Date(value).getTime() > Date.now();
}
