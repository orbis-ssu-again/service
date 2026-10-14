import { hasSupabasePublicConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getGitHubIdentityFromUser } from "./identity";

export type { GitHubSession } from "./identity";
export { getGitHubIdentityFromUser } from "./identity";

export async function getGitHubSession() {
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

    return getGitHubIdentityFromUser(user);
  } catch {
    return null;
  }
}
