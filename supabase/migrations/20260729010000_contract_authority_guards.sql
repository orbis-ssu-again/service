-- Keep sponsor verification and pre-funding offer visibility aligned with the
-- GIDAN contract authority boundary.

create or replace function private.reset_sponsor_verification_on_identity_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if
    old.company_name is distinct from new.company_name
    or old.contact_email is distinct from new.contact_email
  then
    new.is_verified := false;
  end if;

  return new;
end;
$$;

drop trigger if exists reset_sponsor_verification_on_identity_change
  on public.sponsors;
create trigger reset_sponsor_verification_on_identity_change
before update of company_name, contact_email
on public.sponsors
for each row
execute function private.reset_sponsor_verification_on_identity_change();

create or replace function private.is_agreement_party(
  target_agreement_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.agreements as agreement
    left join public.sponsors as sponsor
      on sponsor.id = agreement.sponsor_id
    left join public.developers as developer
      on developer.id = agreement.developer_id
    where
      agreement.id = target_agreement_id
      and (
        sponsor.user_id = (select auth.uid())
        or (
          developer.user_id = (select auth.uid())
          and agreement.funded_at is not null
          and agreement.state in (
            'assigned',
            'active',
            'completed',
            'refundable',
            'refunded'
          )
        )
      )
  );
$$;

create or replace function private.is_private_offer_party(
  target_private_offer_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.private_offers as offer
    left join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    left join public.developers as developer
      on developer.id = offer.developer_id
    left join public.agreements as agreement
      on agreement.private_offer_id = offer.id
    where
      offer.id = target_private_offer_id
      and (
        sponsor.user_id = (select auth.uid())
        or (
          developer.user_id = (select auth.uid())
          and agreement.funded_at is not null
          and agreement.state in (
            'assigned',
            'active',
            'completed',
            'refundable',
            'refunded'
          )
        )
      )
  );
$$;

create or replace function private.is_agreement_milestone_party(
  target_agreement_milestone_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.agreement_milestones as milestone
    where
      milestone.id = target_agreement_milestone_id
      and private.is_agreement_party(milestone.agreement_id)
  );
$$;

create or replace function private.is_chain_transaction_party(
  target_chain_transaction_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.chain_transactions as transaction
    left join public.agreement_milestones as milestone
      on milestone.id = transaction.agreement_milestone_id
    where
      transaction.id = target_chain_transaction_id
      and (
        (
          transaction.agreement_id is not null
          and private.is_agreement_party(transaction.agreement_id)
        )
        or (
          milestone.agreement_id is not null
          and private.is_agreement_party(milestone.agreement_id)
        )
      )
  );
$$;

create or replace function private.is_dispute_party(
  target_dispute_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.disputes as dispute
    join public.agreement_milestones as milestone
      on milestone.id = dispute.agreement_milestone_id
    where
      dispute.id = target_dispute_id
      and private.is_agreement_party(milestone.agreement_id)
  );
$$;

alter table public.agreement_offer_attachments
  add constraint agreement_offer_attachments_agreement_hash_key
  unique (agreement_id, content_sha256);

drop policy if exists "Agreement parties read offer attachments"
  on public.agreement_offer_attachments;
create policy "Agreement parties read offer attachments"
on public.agreement_offer_attachments
for select
to authenticated
using (private.is_agreement_party(agreement_id));

drop policy if exists "Users upload own agreement attachments"
  on storage.objects;

drop policy if exists "Agreement parties read attachment objects"
  on storage.objects;
create policy "Agreement parties read attachment objects"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'agreement-offer-attachments'
  and exists (
    select 1
    from public.agreement_offer_attachments as attachment
    where
      attachment.storage_path = storage.objects.name
      and private.is_agreement_party(attachment.agreement_id)
  )
);

alter table public.chain_transactions
  drop constraint chain_transactions_source_record_type_check;

alter table public.chain_transactions
  add constraint chain_transactions_source_record_type_check check (
    source_record_type is null
    or source_record_type in (
      'milestone_submission',
      'revision_request',
      'dispute',
      'quest_application'
    )
  );

alter table public.chain_transactions
  drop constraint chain_transactions_source_action_check;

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
    or (
      source_record_type = 'quest_application'
      and action = 'assign_developer'
    )
  );
