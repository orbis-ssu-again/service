import { revalidatePath } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type VerificationRequest = {
  id: string;
  company_name_snapshot: string;
  contact_email_snapshot: string;
  official_domain: string;
  representative_name: string;
  evidence_note: string;
  submitted_at: string;
  sponsors: {
    id: string;
    is_verified: boolean;
    users: {
      email: string | null;
    } | null;
  } | null;
};

type DecidedRequest = {
  id: string;
  company_name_snapshot: string;
  contact_email_snapshot: string;
  official_domain: string;
  representative_name: string;
  status: "verified" | "rejected" | "superseded";
  review_note: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  users: {
    email: string | null;
    username: string | null;
  } | null;
  sponsor_verification_actions: Array<{
    id: string;
    decision: "verified" | "rejected";
    note: string | null;
    created_at: string;
    users: {
      email: string | null;
      username: string | null;
    } | null;
  }>;
};

const DECISION_LABELS: Record<string, string> = {
  verified: "확인 승인",
  rejected: "반려",
  superseded: "요청 무효화",
};

const DECISION_BADGES: Record<string, string> = {
  verified: "badge badge-ok",
  rejected: "badge badge-risk",
  superseded: "badge badge-off",
};

export default async function AdminSponsorsPage() {
  const administrator = await getAdministrator();
  if (!administrator) {
    notFound();
  }

  const admin = createSupabaseAdminClient();
  const [
    { data, error },
    { data: decidedData, error: decidedError },
  ] = await Promise.all([
    admin
      .from("sponsor_verification_requests")
      .select(
        "id, company_name_snapshot, contact_email_snapshot, official_domain, representative_name, evidence_note, submitted_at, sponsors(id, is_verified, users(email))",
      )
      .eq("status", "pending")
      .order("submitted_at", { ascending: true })
      .limit(100),
    // The decisions themselves. Until this query existed the RPC wrote
    // sponsor_verification_actions and nothing in the repository ever read it,
    // so "append-only 감사 이력" was stored and never shown. `superseded` is
    // included on purpose: the RPC sets it when the sponsor edited their
    // identity mid-review, which silently removed them from the pending queue
    // with no trace on either side.
    admin
      .from("sponsor_verification_requests")
      .select(
        [
          "id",
          "company_name_snapshot",
          "contact_email_snapshot",
          "official_domain",
          "representative_name",
          "status",
          "review_note",
          "submitted_at",
          "reviewed_at",
          "users!sponsor_verification_requests_reviewed_by_fkey(email, username)",
          "sponsor_verification_actions(id, decision, note, created_at, users(email, username))",
        ].join(", "),
      )
      .in("status", ["verified", "rejected", "superseded"])
      .order("submitted_at", { ascending: false })
      .limit(100),
  ]);
  if (error) {
    throw new Error(`후원사 확인 요청을 불러오지 못했습니다: ${error.message}`);
  }
  if (decidedError) {
    console.error(
      "[admin-sponsors] failed to load the verification decision history",
      decidedError,
    );
  }
  const requests = (data ?? []) as unknown as VerificationRequest[];
  const decided = (decidedData ?? []) as unknown as DecidedRequest[];

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">관리자 · 후원사</p>
            <h1>후원사 확인</h1>
          </div>
          <p>
            회사 이름과 공식 도메인, 담당자 연락처가 서로 맞는지 확인하고
            승인할지 결정합니다. 결정은 지울 수 없는 기록으로 남습니다.
          </p>
        </div>

        <div className="stack-lg">
          {requests.length > 0 ? (
            <div className="next-action">
              <div>
                <span>지금 할 일</span>
                <strong>후원사 {requests.length}곳 검토</strong>
                <p>
                  후원사 확인과 지갑 연결이 끝나야 계약을 만들 수 있습니다.
                </p>
              </div>
              <Link className="link" href="/admin">
                다른 검토 대기열 보기
              </Link>
            </div>
          ) : null}

          <div>
            <div className="section-head">
              <h2>검토 대기</h2>
              <p>요청이 들어온 순서대로 놓았습니다.</p>
            </div>
            {requests.length === 0 ? (
              <div className="empty">
                <h3>검토를 기다리는 후원사가 없습니다</h3>
                <p>새 확인 요청이 들어오면 이 화면에 줄이 생깁니다.</p>
                <Link className="link" href="/admin">
                  다른 검토 대기열 보기
                </Link>
              </div>
            ) : (
              <ul className="record-list">
                {requests.map((request) => (
                  <li className="record" key={request.id}>
                    <div className="record-main">
                      <h3 className="record-title">
                        {request.company_name_snapshot}
                      </h3>
                      <p className="record-meta">
                        담당 {request.representative_name} ·{" "}
                        {request.contact_email_snapshot}
                      </p>
                      <p className="record-meta">
                        공식 도메인 {request.official_domain} · 요청{" "}
                        {formatDate(request.submitted_at)}
                      </p>
                      <p className="record-meta preserve-lines">
                        {request.evidence_note}
                      </p>
                      <form className="form" action={reviewSponsor}>
                        <input
                          name="requestId"
                          type="hidden"
                          value={request.id}
                        />
                        <label className="field">
                          <span>검토 메모</span>
                          <textarea
                            maxLength={4000}
                            name="note"
                            placeholder="판단 근거를 적으면 결정 기록에 함께 남습니다."
                          />
                        </label>
                        <div className="button-row">
                          <button
                            className="button button-small"
                            name="decision"
                            type="submit"
                            value="verified"
                          >
                            확인 승인
                          </button>
                          <button
                            className="button button-danger button-small"
                            name="decision"
                            type="submit"
                            value="rejected"
                          >
                            반려
                          </button>
                        </div>
                      </form>
                    </div>
                    <div className="record-side">
                      <span className="badge badge-wait">검토 대기</span>
                      <span className="badge badge-off">회사가 낸 주장</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <div className="section-head">
              <h2>지난 확인 결정</h2>
              <p>
                누가 언제 무엇을 결정했는지 남긴 기록입니다. 데이터베이스에서
                수정과 삭제가 막혀 있습니다.
              </p>
            </div>

            {decidedError ? (
              <div className="notice notice-risk">
                <strong>결정 기록을 불러오지 못했습니다.</strong>
                <p>아래가 비어 있어도 결정이 없다는 뜻은 아닙니다.</p>
              </div>
            ) : null}

            {decided.length === 0 && !decidedError ? (
              <div className="empty">
                <h3>아직 남은 결정 기록이 없습니다</h3>
                <p>확인을 승인하거나 반려하면 여기에 쌓입니다.</p>
              </div>
            ) : (
              <ul className="record-list">
                {decided.map((request) => (
                  <li className="record" key={request.id}>
                    <div className="record-main">
                      <h3 className="record-title">
                        {request.company_name_snapshot}
                      </h3>
                      <p className="record-meta">
                        담당 {request.representative_name} ·{" "}
                        {request.contact_email_snapshot} · 공식 도메인{" "}
                        {request.official_domain}
                      </p>
                      {request.status === "superseded" ? (
                        <div className="notice">
                          <strong>심사 도중 후원사가 정보를 고쳤습니다.</strong>
                          <p>
                            이 요청은 대기열에서 빠졌고 새 요청은 자동으로
                            만들어지지 않습니다. 후원사에게 다시 요청하라고
                            알려야 합니다.
                          </p>
                        </div>
                      ) : null}
                      <dl className="desc-list">
                        <div>
                          <dt>요청</dt>
                          <dd>{formatDate(request.submitted_at)}</dd>
                        </div>
                        <div>
                          <dt>결정</dt>
                          <dd>
                            {request.reviewed_at
                              ? formatDate(request.reviewed_at)
                              : "기록 없음"}
                          </dd>
                        </div>
                        <div>
                          <dt>심사자</dt>
                          <dd>
                            {request.users?.username ??
                              request.users?.email ??
                              "기록 없음"}
                          </dd>
                        </div>
                        <div>
                          <dt>메모</dt>
                          <dd>{request.review_note ?? "남긴 메모 없음"}</dd>
                        </div>
                      </dl>
                      {request.sponsor_verification_actions.length > 0 ? (
                        <ul className="bullets">
                          {[...request.sponsor_verification_actions]
                            .sort((left, right) =>
                              right.created_at.localeCompare(left.created_at),
                            )
                            .map((action) => (
                              <li key={action.id}>
                                {formatDate(action.created_at)} ·{" "}
                                {DECISION_LABELS[action.decision] ??
                                  action.decision}{" "}
                                ·{" "}
                                {action.users?.username ??
                                  action.users?.email ??
                                  "심사자 기록 없음"}
                                {action.note ? ` · ${action.note}` : ""}
                              </li>
                            ))}
                        </ul>
                      ) : null}
                    </div>
                    <div className="record-side">
                      <span
                        className={
                          DECISION_BADGES[request.status] ?? "badge badge-off"
                        }
                      >
                        {DECISION_LABELS[request.status] ?? request.status}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

async function reviewSponsor(formData: FormData) {
  "use server";

  const administrator = await getAdministrator();
  if (!administrator) return;

  const requestId = String(formData.get("requestId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  if (
    !requestId ||
    !["verified", "rejected"].includes(decision) ||
    note.length > 4000
  ) {
    return;
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc(
    "review_sponsor_verification",
    {
      requested_admin_user_id: administrator.id,
      requested_request_id: requestId,
      requested_decision: decision,
      requested_note: note,
    },
  );
  if (error || data !== true) {
    throw new Error("후원사 확인 결정을 저장하지 못했습니다.");
  }
  revalidatePath("/admin/sponsors");
  revalidatePath("/sponsors/profile");
}

async function getAdministrator() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data } = await supabase
    .from("users")
    .select("id, role")
    .eq("id", user.id)
    .eq("role", "admin")
    .maybeSingle();
  return data;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
