import Link from "next/link";
import { redirect } from "next/navigation";
import { formatEther } from "viem";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadSponsorForUser } from "@/packages/auth/sponsor";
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
  developers: {
    display_name: string;
  } | null;
  agreement_milestones: Array<{
    amount_atomic: string;
    state: string;
  }>;
};

export default async function SponsorAgreementsPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/developer/github");
  // sponsors.user_id is not readable by the anon-key client; see
  // packages/auth/sponsor.ts.
  const { sponsor, failed } = await loadSponsorForUser(user.id);
  if (failed) throw new Error("후원사 정보를 불러오지 못했습니다.");
  if (!sponsor) redirect("/sponsors/profile");
  const { data } = await supabase
    .from("agreements")
    .select(
      [
        "id",
        "source_type",
        "state",
        "canonical_listing",
        "developers(display_name)",
        "agreement_milestones(amount_atomic, state)",
      ].join(", "),
    )
    .eq("sponsor_id", sponsor.id)
    .order("created_at", { ascending: false });
  const agreements = (data ?? []) as unknown as AgreementListRow[];

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head page-head-row">
          <div className="stack">
            <div>
              <p className="eyebrow">전체 계약</p>
              <h1>{sponsor.company_name}의 계약</h1>
            </div>
            <div className="button-row">
              <Link className="link" href="/sponsors/agreements/new">
                공개 모집 만들기
              </Link>
              <Link className="link" href="/sponsors/mypage">
                후원 현황
              </Link>
            </div>
          </div>
          <Link className="button" href="/sponsors/agreements/private/new">
            직접 제안 만들기
          </Link>
        </div>

        <div className="stack-lg">
          {!sponsor.is_verified ? (
            <p className="notice">
              후원사 확인과 지갑 연결이 끝나야 계약을 만들 수 있습니다. 이미
              만든 계약은 그대로 볼 수 있습니다.{" "}
              <Link href="/sponsors/profile">확인 요청 상태 보기</Link>
            </p>
          ) : null}

          {agreements.length ? (
            <div className="record-list">
              {agreements.map((agreement) => {
                const title =
                  typeof agreement.canonical_listing?.title === "string"
                    ? agreement.canonical_listing.title
                    : "제목 없는 계약";
                const total = agreement.agreement_milestones.reduce(
                  (sum, milestone) => sum + BigInt(milestone.amount_atomic),
                  0n,
                );
                const currentMilestone = agreement.agreement_milestones.find(
                  (milestone) =>
                    [
                      "pending",
                      "submitted",
                      "revision_requested",
                      "disputed",
                    ].includes(milestone.state),
                );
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
                            "sponsor",
                            agreement.state,
                            currentMilestone?.state ?? null,
                          )}
                        </strong>
                      </p>
                      <p className="record-meta">
                        {sourceTypeLabel(agreement.source_type)} ·{" "}
                        {agreement.developers?.display_name ?? "선정 전"}
                      </p>
                    </div>
                    <div className="record-side">
                      <span className={stateBadgeClassName(agreement.state)}>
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
          ) : (
            <div className="empty">
              <h2>아직 만든 계약이 없습니다</h2>
              <p>개발자를 골라 제안하거나, 공개로 모집할 수 있습니다.</p>
              <Link className="link" href="/developers">
                개발자 둘러보기
              </Link>
            </div>
          )}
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
