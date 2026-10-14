-- Operational workflow hardening for native-asset agreement creation and
-- idempotent dispute timelines.

alter table public.private_offers
alter column total_amount type numeric(78, 18);

alter table public.private_offer_milestones
alter column amount type numeric(78, 18);

alter table public.challenge_quests
alter column reward_amount type numeric(78, 18);

alter table public.case_actions
add column chain_transaction_id uuid
  references public.chain_transactions(id) on delete restrict;

alter table public.case_actions
add constraint case_actions_chain_action_unique unique (
  dispute_id,
  action_type,
  chain_transaction_id
);

alter table public.chain_transactions
add constraint chain_transactions_source_action_check check (
  source_record_type is null
  or (
    source_record_type = 'milestone_submission'
    and action = 'submit_milestone'
  )
  or (
    source_record_type = 'revision_request'
    and action = 'request_revision'
  )
  or (
    source_record_type = 'dispute'
    and action in ('open_dispute', 'resolve_dispute')
  )
);

create index chain_transactions_source_record_idx
  on public.chain_transactions (
    source_record_type,
    source_record_id,
    created_at desc
  )
  where source_record_id is not null;

comment on column public.case_actions.chain_transaction_id is
  'Optional idempotency link for an onchain dispute timeline action.';
