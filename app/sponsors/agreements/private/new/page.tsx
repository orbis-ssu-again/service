import Link from "next/link";
import { TestnetNotice } from "@/app/components/TestnetNotice";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadSponsorForUser } from "@/packages/auth/sponsor";
import { PrivateAgreementOfferForm } from "./PrivateAgreementOfferForm";

export const dynamic = "force-dynamic";

type ListingRow = {
  developer_display_name: string;
  headline: string;
  id: string;
  wallet_address: string;
};

type PageProps = {
  searchParams: Promise<{ developer?: string }>;
};

export default async function NewPrivateSponsorAgreementPage({
  searchParams,
}: PageProps) {
  const params = await searchParams;
  const { developers, isSignedIn, isVerifiedSponsor } =
    await loadPageData();

  if (!isSignedIn || !isVerifiedSponsor) {
    return (
      <main>
        <div className="page page-narrow section-shell">
          <div className="page-head">
            <div>
              <p className="eyebrow">직접 제안</p>
              <h1>후원사 확인을 먼저 마쳐 주세요</h1>
            </div>
            <p>
              후원사 확인과 지갑 연결이 끝나야 계약을 만들 수 있습니다.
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
      <div className="page page-narrow section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">직접 제안</p>
            <h1>어떤 작업을 맡기시겠어요</h1>
          </div>
          <p>
            작업 내용과 단계별 금액, 완료 조건을 적고 마지막에 전체 내용을 펼쳐
            확인합니다. 예치는 계약이 만들어진 뒤 지갑 서명으로 진행합니다.
          </p>
        </div>

        <div className="stack-lg">
          <TestnetNotice />

          <PrivateAgreementOfferForm
            developers={developers}
            initialDeveloperListingId={params.developer}
          />
        </div>
      </div>
    </main>
  );
}

async function loadPageData() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      developers: [],
      isSignedIn: false,
      isVerifiedSponsor: false,
    };
  }

  // sponsors.user_id is not readable by the anon-key client; see
  // packages/auth/sponsor.ts. The listing read below stays on the session
  // client because public_developer_listings is granted to authenticated.
  const [{ sponsor }, { data }] = await Promise.all([
    loadSponsorForUser(user.id),
    supabase
      .from("public_developer_listings")
      .select("id, developer_display_name, headline, wallet_address")
      .order("published_at", { ascending: false })
      .limit(100),
  ]);
  const developers = ((data ?? []) as ListingRow[]).map((listing) => ({
    displayName: listing.developer_display_name,
    headline: listing.headline,
    id: listing.id,
    walletAddress: listing.wallet_address,
  }));

  return {
    developers,
    isSignedIn: true,
    isVerifiedSponsor: Boolean(sponsor?.is_verified),
  };
}
