import Link from "next/link";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  DEMO_BADGE_LABEL,
  DEMO_MODE,
  DEMO_NOTICE,
} from "@/packages/demo/config";
import { hasSupabasePublicConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { BrandMark } from "./BrandMark";

const publicNavigation = [
  { href: "/#how-it-works", label: "작동 방식" },
  { href: "/challenges", label: "퀘스트" },
  { href: "/developers", label: "개발자" },
  { href: "/sponsors", label: "후원사" },
];

type HeaderCapabilities = {
  isAdmin: boolean;
  isDeveloper: boolean;
  isSignedIn: boolean;
  isSponsor: boolean;
};

export async function SiteHeader() {
  const capabilities = await loadHeaderCapabilities();
  const workspaceNavigation = capabilities.isAdmin
    ? [
        { href: "/admin/sponsors", label: "후원사 확인" },
        { href: "/admin/disputes", label: "분쟁 검토" },
      ]
    : capabilities.isSponsor
      ? [
          { href: "/sponsors/mypage", label: "후원 대시보드" },
          { href: "/sponsors/agreements", label: "내 계약" },
        ]
      : capabilities.isDeveloper
        ? [
            { href: "/developer/github", label: "내 평가" },
            { href: "/developer/applications", label: "내 지원" },
            { href: "/developer/agreements", label: "내 계약" },
          ]
        : [];
  const navigation = [...publicNavigation, ...workspaceNavigation];
  const primaryHref = capabilities.isAdmin
    ? "/admin/disputes"
    : capabilities.isSponsor
      ? "/sponsors/mypage"
      : capabilities.isDeveloper
        ? "/developer/github"
        : // Signed in with no role yet, or signed out entirely: both need to
          // pick a role, and /login forwards there once the wallet is verified.
          capabilities.isSignedIn
          ? "/onboarding"
          : "/login";
  // Same branch order as primaryHref above: the label has to name the screen
  // the button actually opens, so each role gets its own word instead of one
  // "내 작업 열기" standing in for three different destinations.
  const primaryLabel = capabilities.isAdmin
    ? "검토 대기열"
    : capabilities.isSponsor
      ? "후원 현황"
      : capabilities.isDeveloper
        ? "내 작업"
        : capabilities.isSignedIn
          ? "역할 고르기"
          : "지갑으로 시작";

  return (
    <header className="site-header">
      <Link className="brand-lockup" href="/" aria-label="GIDAN 홈">
        <BrandMark />
        <span>GIDAN</span>
      </Link>
      {DEMO_MODE ? (
        // Judges know they are looking at a demo; being explicit about which
        // parts are automatic is what makes the rest credible.
        <span className="badge badge-wait" title={DEMO_NOTICE}>
          {DEMO_BADGE_LABEL}
        </span>
      ) : null}

      <nav className="desktop-nav" aria-label="주요 메뉴">
        {navigation.slice(0, 6).map((item) => (
          <Link href={item.href} key={item.href}>
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="header-actions">
        {capabilities.isSignedIn ? (
          <Link className="link link-quiet" href="/developer/wallet">
            지갑 확인
          </Link>
        ) : null}
        <Link className="button button-small" href={primaryHref}>
          {primaryLabel}
        </Link>
      </div>

      <details className="mobile-navigation">
        <summary>메뉴</summary>
        <nav aria-label="모바일 메뉴">
          {navigation.map((item) => (
            <Link href={item.href} key={item.href}>
              {item.label}
            </Link>
          ))}
          {capabilities.isSignedIn ? (
            <Link href="/developer/wallet">지갑 확인</Link>
          ) : null}
          <Link href={primaryHref}>{primaryLabel}</Link>
        </nav>
      </details>
    </header>
  );
}

async function loadHeaderCapabilities(): Promise<HeaderCapabilities> {
  if (!hasSupabasePublicConfig()) {
    return {
      isAdmin: false,
      isDeveloper: false,
      isSignedIn: false,
      isSponsor: false,
    };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return {
        isAdmin: false,
        isDeveloper: false,
        isSignedIn: false,
        isSponsor: false,
      };
    }
    // The identity above is proven; these three reads only ask which surfaces
    // that identity may see. They go through the service-role client because
    // `authenticated` has no SELECT privilege on sponsors.user_id -- 20260726030000
    // revoked the table and re-granted six columns, and user_id is not among
    // them. PostgreSQL checks column privileges on WHERE too, so the anon-key
    // client gets "permission denied for table sponsors" and the sponsor
    // navigation would never appear for anyone.
    const admin = createSupabaseAdminClient();
    const [
      { data: account, error: accountError },
      { data: developer, error: developerError },
      { data: sponsor, error: sponsorError },
    ] = await Promise.all([
      admin.from("users").select("role").eq("id", user.id).maybeSingle(),
      admin
        .from("developers")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle(),
      admin.from("sponsors").select("id").eq("user_id", user.id).maybeSingle(),
    ]);
    const failure = accountError ?? developerError ?? sponsorError;
    if (failure) {
      // Without this the header silently renders as if the user had no role,
      // which is indistinguishable from actually having none.
      console.error("[site-header] failed to resolve capabilities", failure);
    }
    return {
      isAdmin: account?.role === "admin",
      isDeveloper: Boolean(developer),
      isSignedIn: true,
      isSponsor: Boolean(sponsor),
    };
  } catch {
    return {
      isAdmin: false,
      isDeveloper: false,
      isSignedIn: false,
      isSponsor: false,
    };
  }
}
