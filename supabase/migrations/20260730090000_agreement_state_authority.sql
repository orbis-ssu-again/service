-- Require on-chain evidence before agreement or milestone state may change.
--
-- service_role is BYPASSRLS, so every RLS policy on these tables is irrelevant
-- to the ~20 application files that import lib/supabase/admin.ts. Nothing stopped
-- any of them -- or a bug, or a compromised route -- from writing
-- agreements.state = 'completed' or agreement_milestones.state = 'claimable'
-- with no escrow event behind it. Those two states are what the product treats
-- as "the money is releasable", so they are the ones worth a database-level
-- guard rather than a convention.
--
-- The predicate mirrors deriveAgreementProjection() in
-- packages/blockchain/indexer.ts exactly: for each target state, the set of
-- escrow events that can produce it.
--
-- Why this cannot block the legitimate writer:
--   * runGiwaIndexer persists the chain_events row FIRST (indexer-service.ts
--     ~243-250, finality_status 'confirmed', decoded_payload = event.args) and
--     only then calls applyEventProjection. The state that projection writes is
--     the one mapped from that same event name, so the row it needs is always
--     already committed.
--   * reconcileAgreementFromChain reads getAgreement/getMilestone straight from
--     the contract and may briefly be ahead of the indexed range. If it is, the
--     UPDATE is refused, both call sites ignore the error, and the next indexer
--     pass -- one minute later -- applies it once the event is indexed. A delay,
--     never a permanent block.
--
-- Pre-chain and local-failure states are allowed without evidence: 'draft' and
-- 'funding_submitted' exist before the escrow does, 'failed' is how the product
-- records that the chain never accepted the agreement, and milestone 'pending'
-- is the initial value.

create or replace function private.agreement_state_has_chain_authority(
  target_onchain_agreement_id text,
  target_state text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.chain_events as event
    where
      event.finality_status <> 'removed'
      and event.removed_at is null
      and lower(event.decoded_payload ->> 'agreementId')
        = lower(target_onchain_agreement_id)
      and event.event_name = any (
        case target_state
          when 'funded_unassigned' then array[
            'EscrowCreated',
            'AssignmentRejected',
            'AssignmentExpired'
          ]
          when 'assigned' then array['EscrowCreated', 'DeveloperAssigned']
          when 'active' then array['AgreementAccepted']
          when 'completed' then array['AgreementCompleted']
          when 'refundable' then array['EscrowMarkedRefundable']
          when 'refunded' then array['EscrowRefunded']
          else array[]::text[]
        end
      )
  );
$$;

create or replace function private.guard_agreement_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.state is not distinct from old.state then
    return new;
  end if;

  if new.state in ('draft', 'funding_submitted', 'failed') then
    return new;
  end if;

  if old.onchain_agreement_id is null then
    raise exception
      'Agreement % cannot reach state % before it is bound to the escrow',
      old.id, new.state
      using errcode = 'check_violation';
  end if;

  if not private.agreement_state_has_chain_authority(
    old.onchain_agreement_id,
    new.state
  ) then
    raise exception
      'Agreement % cannot reach state % without a confirmed escrow event',
      old.id, new.state
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_agreement_state on public.agreements;
create trigger guard_agreement_state
before update of state
on public.agreements
for each row
execute function private.guard_agreement_state();

create or replace function private.milestone_state_has_chain_authority(
  target_onchain_agreement_id text,
  target_milestone_index integer,
  target_state text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.chain_events as event
    where
      event.finality_status <> 'removed'
      and event.removed_at is null
      and lower(event.decoded_payload ->> 'agreementId')
        = lower(target_onchain_agreement_id)
      -- milestoneIndex arrives as a JSON number or a numeric string depending on
      -- how viem decoded the argument, so compare on the text form.
      and event.decoded_payload ->> 'milestoneIndex'
        = target_milestone_index::text
      and event.event_name = any (
        case target_state
          when 'submitted' then array['MilestoneSubmitted']
          when 'revision_requested' then array['RevisionRequested']
          when 'disputed' then array['DisputeOpened']
          when 'claimable' then array[
            'MilestoneApproved',
            'ReviewTimeoutClaimed'
          ]
          when 'resolved' then array['DisputeResolved']
          else array[]::text[]
        end
      )
  );
$$;

create or replace function private.guard_agreement_milestone_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  parent_onchain_agreement_id text;
begin
  if new.state is not distinct from old.state then
    return new;
  end if;

  if new.state = 'pending' then
    return new;
  end if;

  select agreement.onchain_agreement_id
  into parent_onchain_agreement_id
  from public.agreements as agreement
  where agreement.id = old.agreement_id;

  if parent_onchain_agreement_id is null then
    raise exception
      'Milestone % cannot reach state % before its agreement is bound to the escrow',
      old.id, new.state
      using errcode = 'check_violation';
  end if;

  if not private.milestone_state_has_chain_authority(
    parent_onchain_agreement_id,
    old.milestone_index,
    new.state
  ) then
    raise exception
      'Milestone % cannot reach state % without a confirmed escrow event',
      old.id, new.state
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists guard_agreement_milestone_state
  on public.agreement_milestones;
create trigger guard_agreement_milestone_state
before update of state
on public.agreement_milestones
for each row
execute function private.guard_agreement_milestone_state();

revoke all on function private.agreement_state_has_chain_authority(text, text)
  from public, anon, authenticated;
revoke all on function private.milestone_state_has_chain_authority(
  text,
  integer,
  text
) from public, anon, authenticated;
revoke all on function private.guard_agreement_state()
  from public, anon, authenticated;
revoke all on function private.guard_agreement_milestone_state()
  from public, anon, authenticated;

comment on function private.guard_agreement_state() is
  'Refuses any agreement state change that no confirmed escrow event can justify. service_role is BYPASSRLS, so this trigger is the only enforcement point.';
comment on function private.guard_agreement_milestone_state() is
  'Refuses any milestone state change that no confirmed escrow event can justify, including the claimable transition that makes funds withdrawable.';
