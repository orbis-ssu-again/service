-- Close the dispute insight worker RPCs to untrusted callers.
--
-- 20260728070000 revoked these three SECURITY DEFINER functions from `public`
-- only. That is not sufficient on Supabase: the platform installs
--   alter default privileges in schema public
--     grant all on functions to postgres, anon, authenticated, service_role;
-- so every function created in `public` receives an *explicit* EXECUTE grant to
-- anon and authenticated at creation time. Revoking the PUBLIC pseudo-role does
-- not touch those explicit grants, so all three stayed reachable over
-- /rest/v1/rpc/... without any credential:
--
--   * claim_dispute_insight_job() returns `setof public.dispute_insight_jobs`,
--     which carries redaction_manifest -- the frozen redacted dispute evidence.
--     Calling it both leaked that row and flipped queued -> running, starving
--     the real worker.
--   * complete_dispute_insight_job() wrote an attacker-supplied summary into
--     dispute_insight_results, disputes.ai_summary and the case_actions
--     timeline. A caller could first claim a job to reach the required
--     'running' state, then forge the AI record administrators and both parties
--     read.
--   * fail_dispute_insight_job() marked any running job failed.
--
-- The evaluation-worker equivalents in 20260728030000 already revoke from
-- `public, anon, authenticated`; this brings the dispute queue in line.
--
-- Trigger functions are revoked too. PostgreSQL checks EXECUTE on a trigger
-- function only at CREATE TRIGGER time, never when the trigger fires, so the
-- existing triggers keep working. Verified empirically on PostgreSQL 17.10
-- before writing this migration.
--
-- public.is_funded_public_challenge is deliberately left alone: five anon and
-- authenticated SELECT policies on challenges, challenge_images,
-- challenge_links, challenge_quests and challenge_milestones call it, and RLS
-- policy expressions are evaluated with the caller's privileges -- revoking it
-- would make every public Open RFP row unreadable.

revoke all on function public.claim_dispute_insight_job()
  from public, anon, authenticated;
revoke all on function public.complete_dispute_insight_job(uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.fail_dispute_insight_job(uuid, text)
  from public, anon, authenticated;

grant execute on function public.claim_dispute_insight_job()
  to service_role;
grant execute on function public.complete_dispute_insight_job(uuid, jsonb)
  to service_role;
grant execute on function public.fail_dispute_insight_job(uuid, text)
  to service_role;

revoke all on function public.handle_new_auth_user()
  from public, anon, authenticated;
revoke all on function public.set_updated_at()
  from public, anon, authenticated;
revoke all on function private.reset_sponsor_verification_on_identity_change()
  from public, anon, authenticated;

comment on function public.claim_dispute_insight_job() is
  'Dispute insight worker claim. service_role only: the returned row contains the frozen redaction manifest.';
comment on function public.complete_dispute_insight_job(uuid, jsonb) is
  'Dispute insight worker completion. service_role only: writes the non-binding AI record both parties read.';
comment on function public.fail_dispute_insight_job(uuid, text) is
  'Dispute insight worker failure. service_role only.';
