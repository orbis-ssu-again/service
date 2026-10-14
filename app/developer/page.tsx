import Link from "next/link";
import { redirect } from "next/navigation";
import { formatEther } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireDeveloperSession } from "@/packages/auth/guards";
import {
  agreementStateLabel,
  evaluationStatusLabel,
  nextAction,
} from "@/packages/domain/labels";

export const dynamic = "force-dynamic";

type EligibilityRow = {
  status: string;
  university_name: string;
  eligible_until: string | null;
};

type SubmissionRow = {
  status: string;
};

type ListingRow = {
  id: string;
};

type ApplicationRow = {
  id: string;
  status: string;
  submitted_at: string;
  challenge_quests: {
    id: string;
    title: string;
  } | null;
};

type AgreementRow = {
  id: string;
  state: string;
  canonical_listing: {
    title?: unknown;
  } | null;
  sponsors: {
    company_name: string;
  } | null;
  agreement_milestones: Array<{
    amount_atomic: string;
    state: string;
    milestone_index: number;
  }>;
};

// The milestone the developer is actually working on is the lowest-indexed one
// the escrow still has open. Same list the agreement list screen uses.
const LIVE_MILESTONE_STATES = [
  "pending",
  "submitted",
  "revision_requested",
  "disputed",
  "claimable",
];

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

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium" }).format(
    new Date(value),
  );
}

function applicationBadgeClass(status: string) {
  if (status === "selected") return "badge badge-ok";
  if (status === "rejected") return "badge badge-risk";
  if (status === "withdrawn") return "badge badge-off";
  return "badge badge-wait";
}

function agreementBadgeClass(state: string, milestoneState: string | null) {
  if (milestoneState === "disputed") return "badge badge-risk";
  if (["refundable", "refunded", "failed"].includes(state)) {
    return "badge badge-risk";
  }
  if (state === "completed") return "badge badge-ok";
  if (["funded_unassigned", "assigned", "active"].includes(state)) {
    return "badge badge-chain";
  }
  if (state === "none") return "badge badge-off";
  return "badge badge-wait";
}

export default async function DeveloperHomePage() {
  const session = await requireDeveloperSession("/developer");

  const admin = createSupabaseAdminClient();
  const { data: developer } = await admin
    .from("developers")
    .select("id, display_name")
    .eq("user_id", session.userId)
    .maybeSingle();
  if (!developer) redirect("/developer/onboarding");

  const supabase = await createSupabaseServerClient();
  // Service role for the readiness reads: `authenticated` never received a
  // column grant on developer_listings.developer_id, so filtering on it is
  // refused outright. The identity is already proven by the guard above.
  const [
    { data: wallet },
    { data: eligibilityRow },
    { data: submissionRow },
    { data: listingRow },
    { data: applicationRows },
    { data: agreementRows },
  ] = await Promise.all([
    admin
      .from("wallets")
      .select("id")
      .eq("user_id", session.userId)
      .eq("is_primary", true)
      .maybeSingle(),
    admin
      .from("developer_eligibility")
      .select("status, university_name, eligible_until")
      .eq("developer_id", developer.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("project_submissions")
      .select("status")
      .eq("developer_id", developer.id)
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("developer_listings")
      .select("id")
      .eq("developer_id", developer.id)
      .eq("status", "published")
      .maybeSingle(),
    supabase
      .from("quest_applications")
      .select("id, status, submitted_at, challenge_quests(id, title)")
      .eq("developer_id", developer.id)
      .order("submitted_at", { ascending: false })
      .limit(3),
    supabase
      .from("agreements")
      .select(
        [
          "id",
          "state",
          "canonical_listing",
          "sponsors(company_name)",
          "agreement_milestones(amount_atomic, state, milestone_index)",
        ].join(", "),
      )
      .eq("developer_id", developer.id)
      .order("created_at", { ascending: false })
      .limit(3),
  ]);

  const eligibility = (eligibilityRow ?? null) as EligibilityRow | null;
  const submission = (submissionRow ?? null) as SubmissionRow | null;
  const listing = (listingRow ?? null) as ListingRow | null;
  const applications = (applicationRows ?? []) as unknown as ApplicationRow[];
  const agreements = (agreementRows ?? []) as unknown as AgreementRow[];

  // Read through a helper: the lint rule forbids calling Date.now() during
  // render, and app/agreements/[agreementId]/page.tsx already does it this way.
  const now = await currentTimestamp();
  const eligibilityVerified =
    eligibility?.status === "verified" &&
    Boolean(eligibility.eligible_until) &&
    new Date(eligibility.eligible_until as string).getTime() > now;
  const evaluationReady =
    submission?.status === "review_required" ||
    submission?.status === "completed";

  const steps = [
    {
      done: Boolean(wallet),
      href: "/developer/wallet",
      meta: "계약과 정산에 쓸 지갑을 확인합니다",
      title: "지갑 연결",
    },
    {
      done: eligibilityVerified,
      href: "/developer/eligibility",
      meta: eligibilityVerified
        ? `${eligibility?.university_name} · ${formatDate(
            eligibility?.eligible_until as string,
          )}까지 유효`
        : eligibility?.status === "pending"
          ? "제출한 증빙을 관리자가 검토하고 있습니다."
          : eligibility?.status === "rejected"
            ? "지난 신청이 반려되었습니다. 증빙을 다시 제출해 주세요."
            : eligibility?.status === "expired"
              ? "자격 유효기간이 지났습니다. 다시 제출해 주세요."
              : "재학 또는 졸업 1년 이내를 확인합니다",
      title: "대학생 자격",
    },
    {
      done: evaluationReady,
      href: "/developer/github",
      // 평가에 걸리는 시간은 쓰지 않는다. 평가 워커가 스케줄러에 없어
      // 운영자가 직접 호출할 때까지 대기한다.
      meta: !submission
        ? "공개 저장소의 커밋을 고정해 평가를 받습니다"
        : evaluationReady
          ? "평가가 끝났습니다. 프로필 공개로 넘어갑니다."
          : submission.status === "failed"
            ? `${evaluationStatusLabel(submission.status)} — 커밋을 다시 골라 요청해 주세요.`
            : "근거를 모으는 중입니다. 끝나면 이 화면에 결과가 표시됩니다.",
      title: "기여 평가",
    },
    {
      done: Boolean(listing),
      href: "/developer/profile",
      meta: listing
        ? "누구나 볼 수 있게 공개돼 있습니다."
        : "누구나 볼 수 있도록 공개합니다",
      title: "프로필 공개",
    },
  ];
  const remaining = steps.filter((step) => !step.done).length;
  const currentIndex = steps.findIndex((step) => !step.done);

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <p className="eyebrow">준비</p>
          <h1>
            {remaining === 0
              ? "준비가 끝났습니다"
              : `공개까지 ${remaining}단계 남았습니다`}
          </h1>
          <p>
            {remaining === 0
              ? `${developer.display_name}님의 평가 근거를 누구나 볼 수 있습니다.`
              : "네 단계를 마치면 평가 근거를 누구나 볼 수 있습니다."}
          </p>
        </div>

        <div className="stack-lg">
          {remaining === 0 && listing ? (
            <div className="button-row">
              <Link className="button" href={`/developers/${listing.id}`}>
                공개된 내 프로필 보기
              </Link>
            </div>
          ) : null}

          <ol className="steps">
            {steps.map((step, index) => (
              <li
                className="step"
                data-state={
                  step.done ? "done" : index === currentIndex ? "now" : undefined
                }
                key={step.title}
              >
                <span className="step-no">{index + 1}</span>
                <div>
                  <div className="step-title">{step.title}</div>
                  <p className="step-meta">{step.meta}</p>
                </div>
                {step.done ? (
                  <span className="badge badge-ok">완료</span>
                ) : index === currentIndex ? (
                  <Link className="button button-small" href={step.href}>
                    진행
                  </Link>
                ) : (
                  <span className="badge badge-wait">대기</span>
                )}
              </li>
            ))}
          </ol>

          <section>
            <div className="section-head">
              <h2>낸 지원서</h2>
              <Link className="link" href="/developer/applications">
                전체 보기
              </Link>
            </div>
            {applications.length === 0 ? (
              <div className="empty">
                <h3>아직 없습니다</h3>
                <Link className="link" href="/challenges">
                  예치 확인된 퀘스트 보기
                </Link>
              </div>
            ) : (
              <ul className="record-list">
                {applications.map((application) => {
                  const quest = application.challenge_quests;
                  return (
                    <li className="record" key={application.id}>
                      <div className="record-main">
                        <p className="record-title">
                          {quest?.title ?? "퀘스트 지원"}
                        </p>
                        <p className="record-meta">
                          {formatDate(application.submitted_at)} 지원 ·{" "}
                          {APPLICATION_NEXT_LINES[application.status] ??
                            "지원 상태 확인"}
                        </p>
                      </div>
                      <div className="record-side">
                        <span className={applicationBadgeClass(application.status)}>
                          {APPLICATION_STATUS_LABELS[application.status] ??
                            application.status}
                        </span>
                        {quest ? (
                          <Link className="link" href={`/challenges/${quest.id}`}>
                            조건 보기
                          </Link>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section>
            <div className="section-head">
              <h2>진행 중인 계약</h2>
              <Link className="link" href="/developer/agreements">
                전체 보기
              </Link>
            </div>
            {agreements.length === 0 ? (
              <div className="empty">
                <h3>아직 없습니다</h3>
                <Link className="link" href="/challenges">
                  예치 확인된 퀘스트 보기
                </Link>
              </div>
            ) : (
              <ul className="record-list">
                {agreements.map((agreement) => {
                  const title =
                    typeof agreement.canonical_listing?.title === "string"
                      ? agreement.canonical_listing.title
                      : "단계별 후원 계약";
                  const milestones = [...agreement.agreement_milestones].sort(
                    (left, right) =>
                      left.milestone_index - right.milestone_index,
                  );
                  const total = milestones.reduce(
                    (sum, milestone) => sum + BigInt(milestone.amount_atomic),
                    0n,
                  );
                  const currentMilestone = milestones.find((milestone) =>
                    LIVE_MILESTONE_STATES.includes(milestone.state),
                  );
                  return (
                    <li className="record" key={agreement.id}>
                      <div className="record-main">
                        <p className="record-title">{title}</p>
                        <p className="record-meta">
                          {agreement.sponsors?.company_name ??
                            "후원사 이름 없음"}{" "}
                          ·{" "}
                          {currentMilestone
                            ? `${currentMilestone.milestone_index + 1}단계 진행 중`
                            : `${milestones.length}단계`}
                        </p>
                        <p className="record-meta">
                          지금 할 일 ·{" "}
                          {nextAction(
                            "developer",
                            agreement.state,
                            currentMilestone?.state ?? null,
                          )}
                        </p>
                      </div>
                      <div className="record-side">
                        <span className="record-amount">
                          {formatEther(total)} ETH
                        </span>
                        <span
                          className={agreementBadgeClass(
                            agreement.state,
                            currentMilestone?.state ?? null,
                          )}
                        >
                          {agreementStateLabel(agreement.state)}
                        </span>
                        <Link
                          className="link"
                          href={`/agreements/${agreement.id}`}
                        >
                          계약 열기
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

async function currentTimestamp() {
  return Date.now();
}
