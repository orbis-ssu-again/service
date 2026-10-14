-- Let a milestone be disputed again after a failed or abandoned wallet intent.
--
-- 20260728010000 line 539 declared
--   agreement_milestone_id uuid not null unique references ...
-- so at most one disputes row could ever exist per milestone. The evidence route
-- (app/api/agreements/[agreementId]/actions/evidence/route.ts) inserts that row
-- BEFORE preparing the wallet transaction, and on failure it does not delete the
-- row -- it only sets intent_status = 'cancelled'. Every later attempt on the
-- same milestone then fails with 23505 forever. With no escrow deployed, the
-- very first attempt permanently removes that milestone's dispute path.
--
-- Deleting the row is not acceptable: the statement and evidence_hash are part
-- of the record even when the party walked away, and dispute_evidence,
-- case_actions, dispute_ai_redactions and dispute_insight_jobs all reference
-- disputes(id) with ON DELETE RESTRICT.
--
-- So keep the invariant that matters -- at most one LIVE dispute per milestone --
-- and let cancelled attempts accumulate as history.

alter table public.disputes
  drop constraint disputes_agreement_milestone_id_key;

create unique index disputes_one_live_per_milestone_idx
on public.disputes (agreement_milestone_id)
where intent_status <> 'cancelled';

comment on index public.disputes_one_live_per_milestone_idx is
  'At most one dispute per milestone that is still draft, prepared, submitted or confirmed. Cancelled attempts stay as history and do not block a retry.';
