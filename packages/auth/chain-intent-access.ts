import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Who may report a transaction hash for a prepared wallet intent.
 *
 * For an EOA intent the answer is only the person who prepared it: they are the
 * one whose wallet was asked to sign, so a different user offering a hash is
 * either confused or probing.
 *
 * A Safe intent is different. The administrator prepares the calldata here, but
 * the execution happens in the Safe UI and may need several owners. The person
 * holding the resulting hash is frequently not the person who prepared it, and
 * requiring an exact match would leave the resolution stuck for no security
 * benefit -- the transaction is verified against the stored calldata and the
 * escrow's own event either way, and only the Safe can produce that event.
 */
export async function canReportIntentTransaction(input: {
  admin: SupabaseClient;
  userId: string;
  intent: { execution_mode?: string | null; submitted_by_user_id?: string | null };
}) {
  if (input.intent.submitted_by_user_id === input.userId) {
    return true;
  }
  if (input.intent.execution_mode !== "safe") {
    return false;
  }

  const { data } = await input.admin
    .from("users")
    .select("id")
    .eq("id", input.userId)
    .eq("role", "admin")
    .maybeSingle();

  return Boolean(data);
}
