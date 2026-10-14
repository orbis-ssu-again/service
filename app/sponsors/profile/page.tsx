import Link from "next/link";
import { OnboardingChecklist } from "@/app/components/OnboardingChecklist";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { SponsorProfileForm } from "./SponsorProfileForm";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "후원사 프로필",
  description: "GIDAN 후원사 기본 정보를 등록합니다.",
};

export default async function SponsorProfilePage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <main>
        <div className="page page-narrow section-shell">
          <div className="page-head">
            <div>
              <p className="eyebrow">후원사 등록</p>
              <h1>지갑으로 먼저 로그인해 주세요</h1>
            </div>
            <p>
              후원사는 GitHub 계정이 필요하지 않습니다. 예치와 정산에 쓸 지갑으로
              로그인하면 회사 정보를 등록하고 계약을 만들 수 있습니다.
            </p>
          </div>
          <Link className="button" href="/login?next=/sponsors/profile">
            지갑으로 시작
          </Link>
        </div>
      </main>
    );
  }

  const admin = createSupabaseAdminClient();
  const { data: sponsor } = await admin
    .from("sponsors")
    .select("id, company_name, contact_email, official_domain, is_verified")
    .eq("user_id", user.id)
    .maybeSingle();
  const [{ data: latestRequest }, { data: wallet }] = await Promise.all([
    sponsor
    ? await admin
        .from("sponsor_verification_requests")
        .select(
          "representative_name, evidence_note, status",
        )
        .eq("sponsor_id", sponsor.id)
        .order("submitted_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : Promise.resolve({ data: null }),
    admin
      .from("wallets")
      .select("id")
      .eq("user_id", user.id)
      .eq("is_primary", true)
      .maybeSingle(),
  ]);
  // A verified sponsor with a pending request is asking to change their
  // official domain. They stay verified under the approved one, so this is not
  // "pending" -- it must not read as if their contracts were blocked.
  const verificationStatus = sponsor?.is_verified
    ? latestRequest?.status === "pending"
      ? "reverification_pending"
      : "verified"
    : latestRequest?.status === "pending"
      ? "pending"
      : latestRequest?.status === "rejected"
        ? "rejected"
        : "not_requested";

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">후원사 등록</p>
            <h1>회사 정보를 등록하고 확인을 요청합니다</h1>
          </div>
          <p>
            프로필은 언제든 다시 고칠 수 있습니다. 예치와 정산은 이 화면이
            아니라 지갑 서명 단계에서 따로 진행합니다.
          </p>
        </div>

        <div className="stack-lg">
          <SponsorProfileForm
            initialCompanyName={sponsor?.company_name ?? ""}
            initialContactEmail={sponsor?.contact_email ?? user.email ?? ""}
            initialOfficialDomain={sponsor?.official_domain ?? ""}
            initialRepresentativeName={
              latestRequest?.representative_name ?? ""
            }
            initialEvidenceNote={latestRequest?.evidence_note ?? ""}
            verificationStatus={verificationStatus}
          />

          <OnboardingChecklist
            eyebrow="후원 준비"
            title="계약을 만들기까지 남은 일"
            steps={[
              {
                complete: true,
                href: "/sponsors/profile",
                label: "지갑으로 로그인",
                note: "지갑 서명으로 로그인했습니다.",
              },
              {
                complete: Boolean(sponsor),
                href: "/sponsors/profile",
                label: "회사 정보와 확인 요청",
                note: "공식 도메인, 담당자, 지갑 관리 주체를 적습니다.",
              },
              {
                complete: verificationStatus === "verified",
                href: "/sponsors/profile",
                label: "후원사 확인",
                note: "관리자가 공식 도메인을 기준으로 확인합니다.",
              },
              {
                complete: Boolean(wallet),
                href: "/developer/wallet",
                label: "지갑 연결",
                note: "예치와 정산에 쓸 지갑을 확인합니다.",
              },
            ]}
          />
        </div>
      </div>
    </main>
  );
}
