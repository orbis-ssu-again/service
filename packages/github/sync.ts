import type { User } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getGitHubIdentityFromUser } from "./identity";

export async function syncGitHubAccount(user: User) {
  const identity = getGitHubIdentityFromUser(user);

  if (!identity) {
    throw new Error("The authenticated user has no valid GitHub identity.");
  }

  const supabaseAdmin = createSupabaseAdminClient();
  const { error } = await supabaseAdmin.from("github_accounts").upsert(
    {
      user_id: identity.gidanUserId,
      github_user_id: identity.githubUserId,
      github_username: identity.login,
      avatar_url: identity.avatarUrl,
      profile_url: `https://github.com/${encodeURIComponent(identity.login)}`,
      connected_at: new Date().toISOString(),
    },
    {
      onConflict: "user_id",
    },
  );

  if (error) {
    throw new Error(`GitHub account sync failed: ${error.message}`);
  }

  return identity;
}

/**
 * Creates the developer profile and role.
 *
 * This must only be called from an explicit developer onboarding action. It is
 * deliberately NOT called from the GitHub OAuth callback: connecting a GitHub
 * account proves identity and must not by itself grant a developer role, or a
 * visitor who only intended to browse — or to register as a sponsor — is
 * silently turned into a developer.
 */
export async function ensureDeveloperProfile(input: {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}) {
  const supabaseAdmin = createSupabaseAdminClient();
  const [roleResult, developerResult] = await Promise.all([
    supabaseAdmin
      .from("users")
      .update({ role: "developer" })
      .eq("id", input.userId)
      .eq("role", "unassigned"),
    supabaseAdmin.from("developers").upsert(
      {
        user_id: input.userId,
        display_name: input.displayName,
        avatar_url: input.avatarUrl,
      },
      {
        onConflict: "user_id",
        ignoreDuplicates: true,
      },
    ),
  ]);

  if (roleResult.error) {
    throw new Error(
      `Developer role bootstrap failed: ${roleResult.error.message}`,
    );
  }

  if (developerResult.error) {
    throw new Error(
      `Developer profile bootstrap failed: ${developerResult.error.message}`,
    );
  }
}
