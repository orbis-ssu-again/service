import { NextRequest, NextResponse } from "next/server";
import { syncGitHubAccount } from "@/packages/github/sync";
import { safeGitHubRedirectPath } from "@/packages/github/redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function errorRedirect(request: NextRequest, error: string) {
  return NextResponse.redirect(
    new URL(`/developer/github?error=${encodeURIComponent(error)}`, request.url),
  );
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const providerError = request.nextUrl.searchParams.get("error");
  const nextPath = safeGitHubRedirectPath(
    request.nextUrl.searchParams.get("next"),
  );

  if (providerError || !code) {
    return errorRedirect(request, "github_connection_failed");
  }

  try {
    const supabase = await createSupabaseServerClient();
    // This callback serves identity linking on top of a wallet session. The
    // exchange can legitimately fail when the session already carries the newly
    // linked identity, so a linked GitHub identity — not the exchange result —
    // is what decides success.
    const { error: exchangeError } =
      await supabase.auth.exchangeCodeForSession(code);

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      throw exchangeError ?? userError ?? new Error("Supabase user was not found.");
    }

    // Identity only. The developer profile and role are created exclusively by
    // the explicit onboarding action at PUT /api/developer/profile.
    await syncGitHubAccount(user);

    return NextResponse.redirect(new URL(nextPath, request.url));
  } catch (error) {
    console.error(
      "GitHub OAuth callback failed:",
      error instanceof Error ? error.message : "Unknown error",
    );

    return errorRedirect(request, "github_connection_failed");
  }
}
