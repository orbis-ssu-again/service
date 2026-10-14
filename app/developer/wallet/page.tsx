import Link from "next/link";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireSession } from "@/packages/auth/guards";
import { WalletLinkClient } from "./WalletLinkClient";

export const dynamic = "force-dynamic";

export default async function DeveloperWalletPage() {
  // Sponsors reach this page too, so a developer profile is not required here.
  await requireSession("/developer/wallet");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // Service role for the checklist reads: `authenticated` has column-level
  // SELECT on developer_listings and developer_id was never granted, so a
  // filter on it is refused outright. The identity is already proven above.
  const admin = createSupabaseAdminClient();
  const [{ data: developer }, { data: wallet }] = user
    ? await Promise.all([
        admin
          .from("developers")
          .select("id")
          .eq("user_id", user.id)
          .maybeSingle(),
        admin
          .from("wallets")
          .select("id")
          .eq("user_id", user.id)
          .eq("is_primary", true)
          .maybeSingle(),
      ])
    : [{ data: null }, { data: null }];
  const [{ data: eligibility }, { data: evaluation }, { data: listing }] =
    developer
      ? await Promise.all([
          admin
            .from("developer_eligibility")
            .select("id")
            .eq("developer_id", developer.id)
            .eq("status", "verified")
            .limit(1)
            .maybeSingle(),
          admin
            .from("project_submissions")
            .select("id")
            .eq("developer_id", developer.id)
            .in("status", ["review_required", "completed"])
            .limit(1)
            .maybeSingle(),
          admin
            .from("developer_listings")
            .select("id")
            .eq("developer_id", developer.id)
            .eq("status", "published")
            .maybeSingle(),
        ])
      : [{ data: null }, { data: null }, { data: null }];
  const readyCount = [wallet, eligibility, evaluation, listing].filter(Boolean)
    .length;

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="stack">
          <Link className="link-quiet" href="/developer">
            개발자 홈으로
          </Link>
          <div className="page-head">
            <p className="eyebrow">지갑 연결</p>
            <h1>계약에 쓸 지갑을 확인합니다</h1>
            <p>
              이 지갑으로 계약을 수락하고 후원금을 받습니다. 처음 확인한 지갑은
              나중에 바꿀 수 없으니 주소를 다시 확인해 주세요.
            </p>
          </div>
        </div>

        <div className="stack-lg">
          <WalletLinkClient />

          <div>
            <div className="section-head">
              <h2>남은 준비</h2>
              <p>공개까지 필요한 네 단계 중 {readyCount}단계를 마쳤습니다.</p>
            </div>
            <p className="form-hint">
              나머지 단계는 개발자 홈에서 순서대로 이어서 할 수 있습니다.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
