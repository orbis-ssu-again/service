import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeGitHubRedirectPath } from "@/packages/github/redirect";

export const dynamic = "force-dynamic";

/**
 * Links a GitHub identity to the wallet-authenticated session.
 *
 * Login is wallet-first, so GitHub is never a sign-in method here — it is an
 * additional identity that developers attach to prove repository ownership.
 */
export async function GET(request: NextRequest) {
  const nextPath = safeGitHubRedirectPath(
    request.nextUrl.searchParams.get("next"),
  );

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.redirect(
        new URL(
          `/login?next=${encodeURIComponent(nextPath)}`,
          request.url,
        ),
      );
    }

    const callbackUrl = new URL("/api/auth/callback/github", request.url);
    callbackUrl.searchParams.set("next", nextPath);

    const { data, error } = await supabase.auth.linkIdentity({
      provider: "github",
      options: {
        redirectTo: callbackUrl.toString(),
        scopes: "read:user",
        skipBrowserRedirect: true,
      },
    });

    if (error || !data.url) {
      throw error ?? new Error("Supabase did not return a link URL.");
    }

    return NextResponse.redirect(data.url);
  } catch {
    return NextResponse.redirect(
      new URL("/developer/github?error=configuration", request.url),
    );
  }
}
