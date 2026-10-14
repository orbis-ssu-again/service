import Link from "next/link";
import { redirect } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { requireSession } from "@/packages/auth/guards";
import { DeveloperOnboardingForm } from "./DeveloperOnboardingForm";

export const dynamic = "force-dynamic";

export default async function DeveloperOnboardingPage() {
  const session = await requireSession("/developer/onboarding");

  const admin = createSupabaseAdminClient();
  const { data: developer } = await admin
    .from("developers")
    .select("id")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (developer) {
    redirect("/developer/github");
  }

  return (
    <main>
      <div className="page page-narrow section-shell">
        <div className="page-head">
          <p className="eyebrow">개발자 등록</p>
          <h1>개발자로 시작합니다</h1>
          <p>
            로그인만으로는 개발자 프로필이 만들어지지 않습니다. 여기서 동의할
            때에만 프로필이 생깁니다.
          </p>
        </div>

        <div className="stack-lg">
          <DeveloperOnboardingForm
            initialDisplayName={
              session.github?.name ?? session.github?.login ?? ""
            }
          />

          <p className="form-hint">
            후원사로만 활동한다면 개발자 프로필은 필요하지 않습니다.{" "}
            <Link className="link" href="/sponsors/profile">
              후원사 프로필 등록으로 이동
            </Link>
          </p>
        </div>
      </div>
    </main>
  );
}
