import type { User } from "@supabase/supabase-js";

export type GitHubSession = {
  gidanUserId: string;
  githubUserId: number;
  login: string;
  name: string | null;
  avatarUrl: string;
};

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function getGitHubIdentityFromUser(user: User) {
  const githubIdentity = user.identities?.find(
    (identity) => identity.provider === "github",
  );

  if (!githubIdentity) {
    return null;
  }

  const identityData = githubIdentity.identity_data ?? {};
  const rawGitHubUserId =
    identityData.provider_id ?? identityData.sub ?? githubIdentity.id;
  const githubUserId = Number(rawGitHubUserId);
  const login =
    optionalString(identityData.user_name) ??
    optionalString(identityData.preferred_username) ??
    optionalString(user.user_metadata.user_name);

  if (!Number.isSafeInteger(githubUserId) || githubUserId <= 0 || !login) {
    return null;
  }

  return {
    gidanUserId: user.id,
    githubUserId,
    login,
    name:
      optionalString(identityData.full_name) ??
      optionalString(identityData.name) ??
      optionalString(user.user_metadata.full_name) ??
      optionalString(user.user_metadata.name),
    avatarUrl:
      optionalString(identityData.avatar_url) ??
      optionalString(user.user_metadata.avatar_url) ??
      `https://github.com/${encodeURIComponent(login)}.png`,
  } satisfies GitHubSession;
}
