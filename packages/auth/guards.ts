import { redirect } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { GitHubSession } from "@/packages/github/identity";
import { getGidanSession, type GidanSession } from "./session";

/** Requires a wallet login. Use for anything that only needs an account. */
export async function requireSession(nextPath: string): Promise<GidanSession> {
  const session = await getGidanSession();
  if (!session) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  return session;
}

/** Requires a wallet login plus a chosen developer role. */
export async function requireDeveloperSession(
  nextPath: string,
): Promise<GidanSession> {
  const session = await requireSession(nextPath);
  const admin = createSupabaseAdminClient();
  const { data: developer } = await admin
    .from("developers")
    .select("id")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (!developer) {
    redirect("/developer/onboarding");
  }

  return session;
}

/**
 * Requires a linked GitHub identity on top of the developer role. Only for
 * surfaces that actually read repositories, commits or GitHub evidence.
 */
export async function requireGitHubSession(
  nextPath: string,
): Promise<GidanSession & { github: GitHubSession }> {
  const session = await requireDeveloperSession(nextPath);
  if (!session.github) {
    redirect("/developer/github");
  }

  return { ...session, github: session.github };
}
