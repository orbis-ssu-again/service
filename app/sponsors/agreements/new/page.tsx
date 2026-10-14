import { redirect } from "next/navigation";
import { TestnetNotice } from "@/app/components/TestnetNotice";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AgreementCreationForm } from "./AgreementCreationForm";

export const dynamic = "force-dynamic";

export default async function NewSponsorAgreementPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/developer/github");

  // Service role: `authenticated` cannot read sponsors.user_id (20260726030000
  // re-granted six columns and user_id is not one), and PostgreSQL checks
  // column privileges on WHERE, so the anon-key client is refused outright and
  // every sponsor would be bounced back to /sponsors/profile forever.
  const admin = createSupabaseAdminClient();
  const { data: sponsor, error } = await admin
    .from("sponsors")
    .select("id, is_verified")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("[sponsor-open-rfp] failed to load the sponsor", error);
    throw new Error("후원사 정보를 불러오지 못했습니다.");
  }
  if (!sponsor) redirect("/sponsors/profile");
  if (!sponsor.is_verified) redirect("/sponsors/profile");

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">공개 모집</p>
            <h1>어떤 작업을 맡기시겠어요</h1>
          </div>
          <p>
            여기서는 조건만 정합니다. 저장하면 계약 화면에서 전체 후원금을 한
            번에 예치하고, 예치가 끝난 뒤 지원자 중 한 명을 선정합니다.
          </p>
        </div>

        <div className="stack-lg">
          <ol className="steps">
            <li className="step" data-state="now">
              <span className="step-no">1</span>
              <div>
                <span className="step-title">작업 내용</span>
                <p className="step-meta">
                  무엇을 맡길지, 어떤 공개 저장소인지 적습니다.
                </p>
              </div>
            </li>
            <li className="step">
              <span className="step-no">2</span>
              <div>
                <span className="step-title">단계와 금액</span>
                <p className="step-meta">
                  단계마다 금액과 완료 조건을 정합니다.
                </p>
              </div>
            </li>
            <li className="step">
              <span className="step-no">3</span>
              <div>
                <span className="step-title">확인과 예치</span>
                <p className="step-meta">
                  계약 화면에서 전체 후원금을 한 번에 예치합니다.
                </p>
              </div>
            </li>
          </ol>

          <TestnetNotice />

          <AgreementCreationForm />
        </div>
      </div>
    </main>
  );
}
