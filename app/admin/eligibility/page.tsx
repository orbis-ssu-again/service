import { revalidatePath } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type EligibilityRow = {
  id: string;
  eligibility_kind: "student" | "recent_graduate";
  university_name: string;
  graduation_date: string | null;
  evidence_path: string | null;
  evidence_sha256: string | null;
  created_at: string;
  developers: {
    display_name: string;
    users: {
      email: string | null;
    } | null;
  } | null;
  eligibility_policies: {
    version: string;
  } | null;
};

const KIND_LABELS: Record<string, string> = {
  student: "재학생",
  recent_graduate: "최근 졸업생",
};

export default async function AdminEligibilityPage() {
  const administrator = await getAdministrator();
  if (!administrator) {
    notFound();
  }

  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("developer_eligibility")
    .select(
      "id, eligibility_kind, university_name, graduation_date, evidence_path, evidence_sha256, created_at, developers(display_name, users(email)), eligibility_policies(version)",
    )
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(100);
  const requests = (data ?? []) as unknown as EligibilityRow[];
  const signedUrls = new Map<string, string>();

  await Promise.all(
    requests.map(async (request) => {
      if (!request.evidence_path) return;
      const { data: signed } = await admin.storage
        .from("eligibility-evidence")
        .createSignedUrl(request.evidence_path, 300);
      if (signed?.signedUrl) {
        signedUrls.set(request.id, signed.signedUrl);
      }
    }),
  );

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">관리자 · 대학생 자격</p>
            <h1>대학생 자격 검토</h1>
          </div>
          <p>
            개발자가 올린 비공개 증빙과 파일 지문을 확인하고 승인하거나
            반려합니다. 결정은 지울 수 없는 기록으로 남고, 승인된 자격만 공개
            프로필에 표시됩니다.
          </p>
        </div>

        <div className="stack-lg">
          {requests.length > 0 ? (
            <div className="next-action">
              <div>
                <span>지금 할 일</span>
                <strong>증빙 {requests.length}건 확인</strong>
                <p>
                  증빙 파일 링크는 연 뒤 5분이 지나면 만료됩니다. 파일을 확인한
                  다음 같은 줄에서 결정하세요.
                </p>
              </div>
              <Link className="link" href="/admin">
                다른 검토 대기열 보기
              </Link>
            </div>
          ) : null}

          {requests.length === 0 ? (
            <div className="empty">
              <h2>검토를 기다리는 증빙이 없습니다</h2>
              <p>
                개발자가 새 증빙을 올리면 이 화면에 줄이 생깁니다.
              </p>
              <Link className="link" href="/admin">
                다른 검토 대기열 보기
              </Link>
            </div>
          ) : (
            <ul className="record-list">
              {requests.map((request) => (
                <li className="record" key={request.id}>
                  <div className="record-main">
                    <h2 className="record-title">
                      {request.developers?.display_name ?? "이름 미기재"}
                    </h2>
                    <p className="record-meta">
                      {request.university_name} ·{" "}
                      {KIND_LABELS[request.eligibility_kind] ??
                        request.eligibility_kind}
                      {request.graduation_date
                        ? ` · 졸업 ${formatDate(request.graduation_date)}`
                        : ""}
                    </p>
                    <p className="record-meta">
                      신청 {formatDateTime(request.created_at)}
                      {request.eligibility_policies?.version
                        ? ` · 적용 기준 ${request.eligibility_policies.version}`
                        : ""}
                      {request.developers?.users?.email
                        ? ` · ${request.developers.users.email}`
                        : ""}
                    </p>
                    <dl className="facts">
                      <div>
                        <dt>파일 지문</dt>
                        <dd>{request.evidence_sha256 ?? "기록 없음"}</dd>
                      </div>
                    </dl>
                    {signedUrls.get(request.id) ? (
                      <Link
                        className="link"
                        href={signedUrls.get(request.id) ?? "#"}
                        target="_blank"
                        rel="noreferrer"
                      >
                        증빙 파일 열기 (5분 뒤 만료)
                      </Link>
                    ) : (
                      <p className="record-meta">
                        증빙 파일 링크를 만들지 못했습니다. 화면을 새로 고친 뒤
                        다시 시도하세요.
                      </p>
                    )}
                    <form className="form" action={reviewEligibility}>
                      <input
                        type="hidden"
                        name="eligibilityId"
                        value={request.id}
                      />
                      <label className="field">
                        <span>검토 메모</span>
                        <textarea
                          name="note"
                          maxLength={4000}
                          placeholder="판단 근거를 적으면 결정 기록에 함께 남습니다."
                        />
                      </label>
                      <div className="button-row">
                        <button
                          className="button button-small"
                          name="decision"
                          value="verified"
                          type="submit"
                        >
                          자격 승인
                        </button>
                        <button
                          className="button button-danger button-small"
                          name="decision"
                          value="rejected"
                          type="submit"
                        >
                          반려
                        </button>
                      </div>
                    </form>
                  </div>
                  <div className="record-side">
                    <span className="badge badge-wait">검토 대기</span>
                    <span className="badge badge-off">비공개 증빙</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}

async function reviewEligibility(formData: FormData) {
  "use server";

  const administrator = await getAdministrator();
  if (!administrator) {
    return;
  }

  const eligibilityId = String(
    formData.get("eligibilityId") ?? "",
  );
  const decision = String(formData.get("decision") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  if (
    !eligibilityId ||
    !["verified", "rejected"].includes(decision) ||
    note.length > 4000
  ) {
    return;
  }

  const admin = createSupabaseAdminClient();
  await admin.rpc("review_developer_eligibility", {
    requested_admin_user_id: administrator.id,
    requested_eligibility_id: eligibilityId,
    requested_decision: decision,
    requested_note: note,
  });

  revalidatePath("/admin/eligibility");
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
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(
    new Date(value),
  );
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
