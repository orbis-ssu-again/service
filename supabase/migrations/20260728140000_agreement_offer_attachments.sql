-- Private agreement offer attachments are stored in a private bucket with
-- metadata tied to the canonical agreement.

create table public.agreement_offer_attachments (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.agreements(id) on delete cascade,
  uploaded_by_user_id uuid not null references public.users(id) on delete restrict,
  file_name text not null check (char_length(file_name) between 1 and 255),
  content_type text not null check (
    content_type in (
      'application/pdf',
      'image/jpeg',
      'image/png',
      'text/plain'
    )
  ),
  file_size integer not null check (file_size > 0 and file_size <= 20971520),
  storage_path text not null unique,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create index agreement_offer_attachments_agreement_created_idx
  on public.agreement_offer_attachments (agreement_id, created_at desc);

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
) values (
  'agreement-offer-attachments',
  'agreement-offer-attachments',
  false,
  20971520,
  array[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'text/plain'
  ]
) on conflict (id) do nothing;

alter table public.agreement_offer_attachments enable row level security;

revoke all on table public.agreement_offer_attachments from anon, authenticated;
grant select on table public.agreement_offer_attachments to authenticated;

create policy "Agreement parties read offer attachments"
on public.agreement_offer_attachments
for select
to authenticated
using (
  exists (
    select 1
    from public.agreements as agreement
    left join public.sponsors as sponsor
      on sponsor.id = agreement.sponsor_id
    left join public.developers as developer
      on developer.id = agreement.developer_id
    where
      agreement.id = agreement_offer_attachments.agreement_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  )
);

create policy "Users upload own agreement attachments"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'agreement-offer-attachments'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Agreement parties read attachment objects"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'agreement-offer-attachments'
  and exists (
    select 1
    from public.agreement_offer_attachments as attachment
    join public.agreements as agreement
      on agreement.id = attachment.agreement_id
    left join public.sponsors as sponsor
      on sponsor.id = agreement.sponsor_id
    left join public.developers as developer
      on developer.id = agreement.developer_id
    where
      attachment.storage_path = storage.objects.name
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  )
);
