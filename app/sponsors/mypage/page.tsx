import Link from "next/link";
import { formatEther } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { nextAction } from "@/packages/domain/labels";
import { SponsorMypageDashboard } from "./SponsorMypageDashboard";

export const dynamic = "force-dynamic";

type SponsorProfile = {
  company_name: string;
  contact_email: string | null;
  id: string;
  is_verified: boolean;
  logo_url: string | null;
};

type AgreementRow = {
  id: string;
  source_type: "direct_offer" | "open_rfp";
  state: string;
  created_at: string;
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

export const metadata = {
  title: "후원 현황",
  description: "만든 계약과 지금 할 일, 정산 금액을 한 화면에서 봅니다.",
};

export default async function SponsorMypage() {
  const dashboard = await loadSponsorDashboard();

  if (!dashboard.isSignedIn || !dashboard.sponsor) {
    return (
      <main>
        <div className="page page-narrow section-shell">
          <div className="page-head">
            <div>
              <p className="eyebrow">후원 현황</p>
              <h1>후원사 프로필을 먼저 등록해 주세요</h1>
            </div>
            <p>
              회사 이름과 연락 이메일을 등록하면 만든 계약과 지금 할 일을 이
              화면에서 볼 수 있습니다.
            </p>
          </div>
          <Link className="button" href="/sponsors/profile">
            후원사 프로필 등록
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main>
      <SponsorMypageDashboard
        agreements={dashboard.agreements}
        sponsor={dashboard.sponsor}
      />
    </main>
  );
}

async function loadSponsorDashboard() {
  const authClient = await createSupabaseServerClient();
  const { data: auth } = await authClient.auth.getUser();

  if (!auth.user) {
    return {
      isSignedIn: false,
      agreements: [],
      sponsor: null,
    };
  }

  const supabase = createSupabaseAdminClient();
  const { data: sponsor } = await supabase
    .from("sponsors")
    .select(
      "id, company_name, contact_email, logo_url, is_verified",
    )
    .eq("user_id", auth.user.id)
    .maybeSingle<SponsorProfile>();

  if (!sponsor) {
    return {
      isSignedIn: true,
      agreements: [],
      sponsor: null,
    };
  }

  const { data } = await supabase
    .from("agreements")
    .select(
      [
        "id",
        "source_type",
        "state",
        "created_at",
        "canonical_listing",
        "developers(display_name)",
        "agreement_milestones(amount_atomic, state)",
      ].join(", "),
    )
    .eq("sponsor_id", sponsor.id)
    .order("created_at", { ascending: false })
    .limit(30);
  const agreements = ((data ?? []) as unknown as AgreementRow[]).map(
    (agreement) => {
      const title =
        typeof agreement.canonical_listing?.title === "string"
          ? agreement.canonical_listing.title
          : "제목 없는 계약";
      const totalAtomic = agreement.agreement_milestones.reduce(
        (sum, milestone) => sum + BigInt(milestone.amount_atomic),
        0n,
      );
      // 승인된 금액은 단계 단위로만 정해진다. 계약 상태로 근사하면 아직
      // 승인하지 않은 단계까지 승인된 것으로 보이므로 단계 상태를 그대로 쓴다.
      const approvedAtomic = agreement.agreement_milestones.reduce(
        (sum, milestone) =>
          milestone.state === "claimable" || milestone.state === "resolved"
            ? sum + BigInt(milestone.amount_atomic)
            : sum,
        0n,
      );
      const currentMilestone = agreement.agreement_milestones.find(
        (milestone) =>
          ["pending", "submitted", "revision_requested", "disputed"].includes(
            milestone.state,
          ),
      );
      return {
        approvedAmountEth: formatEther(approvedAtomic),
        counterparty: agreement.developers?.display_name ?? "선정 전",
        createdAt: agreement.created_at,
        detailHref: `/agreements/${agreement.id}`,
        id: agreement.id,
        nextAction: nextAction(
          "sponsor",
          agreement.state,
          currentMilestone?.state ?? null,
        ),
        sourceType: agreement.source_type,
        state: agreement.state,
        title,
        totalAmountEth: formatEther(totalAtomic),
      };
    },
  );

  return {
    isSignedIn: true,
    agreements,
    sponsor,
  };
}
