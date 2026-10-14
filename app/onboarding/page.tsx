import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getGidanSession } from "@/packages/auth/session";
import { DEMO_MODE } from "@/packages/demo/config";
import { provisionDemoDeveloper } from "@/packages/demo/provision-developer";
import { provisionDemoSponsor } from "@/packages/demo/provision-sponsor";
import { seedDemoAgreement } from "@/packages/demo/seed-agreement";

export const dynamic = "force-dynamic";

/**
 * Demo mode only. A judge signing in for the first time cannot be asked to
 * complete GitHub OAuth, wait for an evaluation and find an administrator to
 * approve their eligibility, so this puts them on the other side of all three.
 * The real path is one line below, unchanged.
 */
async function startDemoDeveloper() {
  "use server";

  if (!DEMO_MODE) return;
  const session = await getGidanSession();
  if (!session) redirect("/login?next=/onboarding");

  await provisionDemoDeveloper({
    userId: session.userId,
    // The login wallet is what the product treats as the developer's payout
    // address. A judge who somehow has no web3 identity still gets a coherent
    // profile rather than a failed insert.
    walletAddress:
      session.loginWalletAddress ??
      `0x${session.userId.replace(/-/gu, "").slice(0, 40)}`,
    displayName: "데모 개발자",
  });

  redirect("/developer");
}

/**
 * Demo mode only. Registration plus an administrator review plus a multi-step
 * quest form is three walls before anything is demonstrable, so the sponsor
 * arrives verified with one funded Open RFP already waiting.
 */
async function startDemoSponsor() {
  "use server";

  if (!DEMO_MODE) return;
  const session = await getGidanSession();
  if (!session) redirect("/login?next=/onboarding");

  const sponsor = await provisionDemoSponsor({
    userId: session.userId,
    walletAddress:
      session.loginWalletAddress ??
      `0x${session.userId.replace(/-/gu, "").slice(0, 40)}`,
  });
  if (sponsor.walletId) {
    await seedDemoAgreement({
      userId: session.userId,
      sponsorId: sponsor.sponsorId,
      sponsorWalletId: sponsor.walletId,
    });
  }

  redirect("/sponsors/mypage");
}

export default async function RoleSelectionPage() {
  const session = await getGidanSession();
  if (!session) {
    redirect("/login?next=/onboarding");
  }

  const admin = createSupabaseAdminClient();
  const [{ data: developer }, { data: sponsor }] = await Promise.all([
    admin
      .from("developers")
      .select("id")
      .eq("user_id", session.userId)
      .maybeSingle(),
    admin
      .from("sponsors")
      .select("id")
      .eq("user_id", session.userId)
      .maybeSingle(),
  ]);

  // Someone who already picked a role does not need to pick again.
  if (developer && !sponsor) {
    redirect("/developer/github");
  }
  if (sponsor && !developer) {
    redirect("/sponsors/mypage");
  }
  if (developer && sponsor) {
    redirect("/sponsors/mypage");
  }

  return (
    <main>
      <section className="page page-narrow section-shell">
        <p className="eyebrow">역할</p>
        <div className="page-head">
          <h1>무엇으로 시작하시겠어요</h1>
          <p>나중에 다른 역할을 추가할 수 있습니다.</p>
        </div>

        <div className="card-grid card-grid-2">
          <div className="panel stack">
            <h2 className="panel-title">개발자</h2>
            <div className="prose">
              <p>
                공개 저장소의 기여로 역량을 남기고 퀘스트를 수행합니다. GitHub
                연결이 필요합니다.
              </p>
            </div>
            {DEMO_MODE ? (
              <form action={startDemoDeveloper}>
                <button className="button" type="submit">
                  개발자로 시작
                </button>
                <p className="form-hint">
                  데모에서는 GitHub 연결, 기여 분석, 자격 검토가 자동으로
                  완료된 상태로 시작합니다.
                </p>
              </form>
            ) : (
              <Link className="button" href="/developer/onboarding">
                개발자로
              </Link>
            )}
          </div>

          <div className="panel stack">
            <h2 className="panel-title">후원사</h2>
            <div className="prose">
              <p>작업을 단계로 나눠 제안하고 후원금을 미리 예치합니다.</p>
            </div>
            {DEMO_MODE ? (
              <form action={startDemoSponsor}>
                <button className="button button-secondary" type="submit">
                  후원사로 시작
                </button>
                <p className="form-hint">
                  데모에서는 후원사 확인이 자동으로 완료되고, 예치까지 끝난
                  퀘스트가 하나 준비됩니다.
                </p>
              </form>
            ) : (
              <Link className="button button-secondary" href="/sponsors/profile">
                후원사로
              </Link>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
