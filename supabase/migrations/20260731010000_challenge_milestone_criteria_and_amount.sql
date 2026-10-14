-- Give the public Open RFP projection the two fields an applicant actually
-- needs: what counts as done, and how much that step pays.
--
-- `agreement_milestones` (the contract-authoritative table) has carried
-- `acceptance_criteria` and `amount_atomic` since 20260728010000, and the
-- direct-offer projection `private_offer_milestones` has `payment_condition`
-- and `amount`. Only `challenge_milestones` -- the one table an anonymous
-- visitor can read -- had neither. The agreement creation route worked around
-- it by concatenating both values into `description`:
--
--     description: [milestone.description, `Acceptance: ${acceptanceCriteria}`]
--       .filter(Boolean).join("\n\n")
--
-- That is lossy in two directions. The quest page cannot tell the summary apart
-- from the completion criteria, so it can only print the blob or nothing; and
-- an English marker ends up inside user-visible Korean copy. Per-step amounts
-- were simply dropped, leaving the public page with a single total.
--
-- Both stay nullable: this is a projection of an agreement that may predate
-- this migration, and a missing value must read as "아직 없습니다" rather than
-- block the insert.

alter table public.challenge_milestones
  add column if not exists acceptance_criteria text,
  add column if not exists amount_atomic numeric(78, 0)
    check (amount_atomic is null or amount_atomic > 0);

comment on column public.challenge_milestones.acceptance_criteria is
  'What the sponsor agreed counts as this step being done. Mirrors '
  'agreement_milestones.acceptance_criteria, which is the authoritative copy.';

comment on column public.challenge_milestones.amount_atomic is
  'Step payout in wei. Mirrors agreement_milestones.amount_atomic. Null on rows '
  'created before this projection carried per-step amounts.';

-- Split the concatenated rows back apart. Two shapes exist because
-- `filter(Boolean)` dropped an empty summary:
--   "Acceptance: <criteria>"                 -- no summary was given
--   "<summary>\n\nAcceptance: <criteria>"    -- both were given
-- A summary that itself contains the marker would split at the wrong place.
-- That is accepted: this table is a preview projection, the authoritative text
-- is untouched in agreement_milestones, and the alternative is leaving every
-- row unusable.
update public.challenge_milestones
set
  acceptance_criteria = case
    when description like 'Acceptance: %' then
      nullif(substring(description from 13), '')
    when position(E'\n\nAcceptance: ' in description) > 0 then
      nullif(
        substring(
          description from position(E'\n\nAcceptance: ' in description) + 14
        ),
        ''
      )
  end,
  description = case
    when description like 'Acceptance: %' then null
    when position(E'\n\nAcceptance: ' in description) > 0 then
      nullif(
        left(description, position(E'\n\nAcceptance: ' in description) - 1),
        ''
      )
    else description
  end
where description is not null
  and (
    description like 'Acceptance: %'
    or position(E'\n\nAcceptance: ' in description) > 0
  );

-- Recover per-step amounts from the contract-authoritative table.
-- `challenge_milestones.milestone_order` is 1-based; `milestone_index` is 0-based.
update public.challenge_milestones as cm
set amount_atomic = am.amount_atomic
from public.challenge_quests as cq
join public.agreements as a on a.challenge_quest_id = cq.id
join public.agreement_milestones as am on am.agreement_id = a.id
where cq.id = cm.challenge_quest_id
  and am.milestone_index = cm.milestone_order - 1
  and cm.amount_atomic is null;
