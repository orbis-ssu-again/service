import Link from "next/link";
import { redirect } from "next/navigation";
import { safeRedirectPath } from "@/packages/auth/redirect";
import { getGidanSession } from "@/packages/auth/session";
import { WalletLoginClient } from "./WalletLoginClient";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{ next?: string }>;
};

export default async function LoginPage({ searchParams }: PageProps) {
  const [session, params] = await Promise.all([
    getGidanSession(),
    searchParams,
  ]);
  const nextPath = safeRedirectPath(params.next, "/onboarding");

  if (session) {
    redirect(nextPath);
  }

  return (
    <main>
      <section className="page page-narrow section-shell">
        <p className="eyebrow">지갑 로그인</p>
        <div className="page-head">
          <h1>지갑으로 들어옵니다</h1>
          <p>
            계약과 정산이 지갑을 기준으로 이뤄지므로 로그인도 지갑으로
            시작합니다. 서명은 소유 확인에만 쓰이고 수수료는 들지 않습니다.
          </p>
        </div>

        <div className="stack">
          <WalletLoginClient nextPath={nextPath} />
          <Link className="link" href="/developers">
            로그인 없이 공개 프로필 보기
          </Link>
        </div>
      </section>
    </main>
  );
}
