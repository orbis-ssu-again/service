import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Resolves the sponsor profile for an already-authenticated user.
 *
 * This exists because `sponsors` cannot be filtered on `user_id` through the
 * anon-key client. 20260726030000 revoked the table from anon and authenticated
 * and re-granted six columns — id, company_name, badge_text, logo_url,
 * is_verified, created_at — and `user_id` is not one of them. PostgreSQL checks
 * column privileges on every reference including the WHERE clause, so such a
 * query fails outright with "permission denied for table sponsors".
 *
 * Every call site that got this wrong discarded the error and read the null as
 * "this user has no sponsor profile", which is indistinguishable from the truth
 * and sends a verified sponsor back to the registration screen forever. Four
 * pages had it independently.
 *
 * The identity must already be proven by the caller; this only asks which
 * sponsor row belongs to it, so the service-role client is the right tool.
 * Widening the grant instead would publish the mapping from wallet identity to
 * sponsor to every visitor.
 */
export type SponsorProfile = {
  id: string;
  company_name: string;
  contact_email: string | null;
  logo_url: string | null;
  is_verified: boolean;
  official_domain: string | null;
};

export async function loadSponsorForUser(
  userId: string,
): Promise<
  | { sponsor: SponsorProfile; failed: false }
  | { sponsor: null; failed: boolean }
> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("sponsors")
    .select(
      "id, company_name, contact_email, logo_url, is_verified, official_domain",
    )
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    // Distinguished from "no row" on purpose: a caller that redirects on a
    // missing profile must not do so because the database was briefly
    // unavailable.
    console.error("[sponsor] failed to resolve the sponsor profile", error);
    return { sponsor: null, failed: true };
  }

  return data
    ? { sponsor: data as SponsorProfile, failed: false }
    : { sponsor: null, failed: false };
}
