import Link from "next/link";
import { redirect } from "next/navigation";
import { formatEther } from "viem";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  agreementStateLabel,
  nextAction,
  sourceTypeLabel,
} from "@/packages/domain/labels";

export const dynamic = "force-dynamic";

type AgreementListRow = {
  id: string;
  source_type: "direct_offer" | "open_rfp";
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

// The states the escrow walks a milestone through while it is still live. The
// lowest-indexed milestone in one of these is what the developer is working on.
const LIVE_MILESTONE_STATES = [
  "pending",
  "submitted",
  "revision_requested",
  "disputed",
  "claimable",
];

/**
 * 실선 배지는 온체인에서 확정된 상태, 점선 배지는 아직 확정되지 않은 상태다.
 */
function stateBadgeClassName(state: string, milestoneState: string | null) {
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

export default async function DeveloperAgreementsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/developer/github");
  const { data: developer } = await supabase
    .from("developers")
    .select("id, display_name")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!developer) redirect("/developer/github");
  const { data, error } = await supabase
    .from("agreements")
    .select(
      [
        "id",
        "source_type",
        "state",
        "canonical_listing",
        "sponsors(company_name)",
        "agreement_milestones(amount_atomic, state, milestone_index)",
      ].join(", "),
    )
    .eq("developer_id", developer.id)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[developer-agreements] failed to load agreements", error);
  }
  const agreements = (data ?? []) as unknown as AgreementListRow[];

  return (
    <main>
      <div className="page section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">내 계약</p>
            <h1>계약마다 지금 할 일</h1>
            <p>
              승인된 금액은 출금 가능 금액으로 쌓입니다. 지갑으로 보내려면
              출금을 한 번 더 눌러야 합니다.
            </p>
          </div>
        </div>

        <div className="stack-lg">
          {error ? (
            <div className="notice notice-risk" role="alert">
              <strong>계약 목록을 불러오지 못했습니다.</strong>
              <p>
                비어 보이는 것은 계약이 없다는 뜻이 아닙니다. 다시 시도해
                주세요.
              </p>
            </div>
          ) : null}

          {agreements.length ? (
            <>
              <div className="record-list">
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
                  const settled = milestones.filter(
                    (milestone) => milestone.state === "resolved",
                  ).length;
                  return (
                    <Link
                      className="record"
                      href={`/agreements/${agreement.id}`}
                      key={agreement.id}
                    >
                      <div className="record-main">
                        <h2 className="record-title">{title}</h2>
                        <p className="record-meta">
                          지금 할 일 ·{" "}
                          <strong>
                            {nextAction(
                              "developer",
                              agreement.state,
                              currentMilestone?.state ?? null,
                            )}
                          </strong>
                        </p>
                        <p className="record-meta">
                          {sourceTypeLabel(agreement.source_type)} ·{" "}
                          {agreement.sponsors?.company_name ??
                            "후원사 이름 없음"}
                        </p>
                        <p className="record-meta">
                          {currentMilestone
                            ? `${currentMilestone.milestone_index + 1}단계 진행 중`
                            : "진행 중인 단계 없음"}
                          {` · 전체 ${milestones.length}단계 중 ${settled}단계 정산 완료`}
                        </p>
                      </div>
                      <div className="record-side">
                        <span
                          className={stateBadgeClassName(
                            agreement.state,
                            currentMilestone?.state ?? null,
                          )}
                        >
                          {agreementStateLabel(agreement.state)}
                        </span>
                        <span className="record-amount">
                          {formatEther(total)} ETH
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>

              <Link className="link" href="/challenges">
                예치 확인된 퀘스트 더 보기
              </Link>
            </>
          ) : null}

          {agreements.length === 0 && !error ? (
            <div className="empty">
              <h2>아직 연결된 계약이 없습니다</h2>
              <p>
                공개 모집에 지원해 선정되거나 후원사의 직접 제안을 수락하면
                여기에 나타납니다.
              </p>
              <Link className="button" href="/challenges">
                예치 확인된 퀘스트 보기
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </main>
  );
}
