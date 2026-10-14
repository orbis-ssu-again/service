import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The evidence tables that carry their own wallet-intent lifecycle.
 *
 * quest_application is deliberately absent: an application is not created by the
 * wallet flow and must survive a failed transaction untouched.
 */
const INTENT_TABLES = {
  milestone_submission: "milestone_submissions",
  revision_request: "revision_requests",
  dispute: "disputes",
} as const;

export type SourceRecordIntentStatus =
  | "submitted"
  | "confirmed"
  | "cancelled";

/**
 * Moves the source record's intent_status alongside its chain transaction.
 *
 * Keeping these in step is not cosmetic. `disputes` has a partial unique index
 * on agreement_milestone_id WHERE intent_status <> 'cancelled'
 * (20260730080000), so a dispute left at 'prepared' or 'submitted' after its
 * transaction failed still occupies the milestone's only live slot and blocks
 * every future dispute on it -- the exact deadlock that index was introduced to
 * remove.
 */
export async function updateSourceRecordIntent(
  admin: SupabaseClient,
  sourceType: string | null,
  sourceRecordId: string | null,
  status: SourceRecordIntentStatus,
) {
  if (!sourceRecordId || !sourceType) return;
  const target =
    sourceType in INTENT_TABLES
      ? INTENT_TABLES[sourceType as keyof typeof INTENT_TABLES]
      : null;
  if (!target) return;

  const { error } = await admin
    .from(target)
    .update({ intent_status: status })
    .eq("id", sourceRecordId);
  if (error) {
    console.error(
      `[chain-intent] failed to set ${target}.intent_status=${status}`,
      error,
    );
  }
}
