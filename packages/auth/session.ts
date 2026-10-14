import type { User } from "@supabase/supabase-js";
import { hasSupabasePublicConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getGitHubIdentityFromUser,
  type GitHubSession,
} from "@/packages/github/identity";

export type GidanSession = {
  userId: string;
  /** Login wallet from the Sign in with Ethereum identity, if any. */
  loginWalletAddress: string | null;
  /** Linked GitHub identity. Required for developers, absent for sponsors. */
  github: GitHubSession | null;
};

function getWeb3AddressFromUser(user: User) {
  const web3Identity = user.identities?.find(
    (identity) => identity.provider === "web3",
  );
  const raw =
    web3Identity?.identity_data?.address ??
    web3Identity?.identity_data?.sub ??
    user.user_metadata?.address;

  return typeof raw === "string" && raw.startsWith("0x") ? raw : null;
}

/**
 * Provider-neutral session accessor.
 *
 * Login is wallet-first (Sign in with Ethereum), so a signed-in user may have
 * no GitHub identity at all. Callers that genuinely need GitHub — anything that
 * reads commits or repositories — must check `github` explicitly rather than
 * treating its absence as "signed out".
 */
export async function getGidanSession(): Promise<GidanSession | null> {
  if (!hasSupabasePublicConfig()) {
    return null;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return null;
    }

    return {
      userId: user.id,
      loginWalletAddress: getWeb3AddressFromUser(user),
      github: getGitHubIdentityFromUser(user),
    };
  } catch {
    return null;
  }
}
