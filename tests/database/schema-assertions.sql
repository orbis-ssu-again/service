\set ON_ERROR_STOP on

do $$
declare
  missing_rls text[];
begin
  select array_agg(expected.table_name order by expected.table_name)
  into missing_rls
  from (
    values
      ('wallet_verification_snapshots'),
      ('wallet_names'),
      ('wallet_link_nonces'),
      ('eligibility_review_actions'),
      ('sponsor_verification_requests'),
      ('sponsor_verification_actions'),
      ('quest_applications'),
      ('agreements'),
      ('agreement_milestones'),
      ('agreement_offer_attachments'),
      ('chain_sync_cursors'),
      ('milestone_submissions'),
      ('revision_requests'),
      ('disputes'),
      ('dispute_evidence'),
      ('dispute_ai_redactions'),
      ('case_actions'),
      ('dispute_insight_jobs'),
      ('dispute_insight_results')
  ) as expected(table_name)
  left join pg_class as relation
    on relation.relname = expected.table_name
  left join pg_namespace as namespace
    on namespace.oid = relation.relnamespace
    and namespace.nspname = 'public'
  where
    relation.oid is null
    or relation.relrowsecurity is not true;

  if missing_rls is not null then
    raise exception 'Missing tables or RLS: %', missing_rls;
  end if;
end;
$$;

do $$
declare
  policy_count integer;
begin
  select count(*)
  into policy_count
  from pg_policies
  where
    schemaname = 'public'
    and tablename in (
      'quest_applications',
      'agreements',
      'agreement_milestones',
      'milestone_submissions',
      'revision_requests',
      'disputes',
      'dispute_evidence',
      'case_actions',
      'chain_transactions',
      'chain_events'
    );

  if policy_count < 18 then
    raise exception 'Expected at least 18 agreement policies, found %',
      policy_count;
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chain_events_chain_contract_tx_log_key'
  ) then
    raise exception 'Missing idempotent chain event key';
  end if;

  if not exists (
    select 1
    from pg_indexes
    where
      schemaname = 'public'
      and indexname = 'wallets_one_primary_per_user_idx'
  ) then
    raise exception 'Missing one-primary-wallet invariant';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'chain_events'
      and column_name = 'chain_transaction_id'
      and is_nullable <> 'YES'
  ) then
    raise exception 'Indexer cannot retain an unreconciled approved event';
  end if;

  if to_regprocedure(
    'public.consume_wallet_link_nonce(uuid,uuid,text,text,bigint)'
  ) is null then
    raise exception 'Missing atomic SIWE nonce consumer';
  end if;

  if to_regprocedure('public.claim_evaluation_job()') is null then
    raise exception 'Missing atomic evaluation job claim';
  end if;

  if to_regprocedure(
    'public.publish_developer_listing(uuid,uuid,text,text[],jsonb)'
  ) is null then
    raise exception 'Missing evidence-bound developer publication';
  end if;

  if to_regprocedure(
    'public.review_developer_eligibility(uuid,uuid,text,text)'
  ) is null then
    raise exception 'Missing atomic administrator eligibility review';
  end if;

  if to_regprocedure(
    'public.review_sponsor_verification(uuid,uuid,text,text)'
  ) is null then
    raise exception 'Missing atomic administrator sponsor review';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'chain_transactions'
      and column_name = 'calldata'
      and is_nullable = 'YES'
  ) then
    raise exception 'Missing exact transaction calldata intent';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'chain_transactions'
      and column_name = 'source_record_id'
  ) then
    raise exception 'Missing append-only evidence transaction binding';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'chain_transactions'
      and column_name = 'verification_snapshot_id'
  ) then
    raise exception 'Missing acceptance assurance transaction binding';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'chain_transactions_source_action_check'
  ) then
    raise exception 'Missing evidence source/action constraint';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where
      conname = 'chain_transactions_source_record_type_check'
      and pg_get_constraintdef(oid) like '%quest_application%'
  ) then
    raise exception 'Missing application-bound assignment intent';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'chain_transactions'
      and column_name = 'assignment_payload'
  ) then
    raise exception 'Missing canonical pending assignment payload';
  end if;

  -- resolve_dispute is executed by the Safe, so from/to/input equality cannot
  -- verify it and the row has to say so at prepare time.
  if not exists (
    select 1
    from pg_constraint
    where
      conrelid = 'public.chain_transactions'::regclass
      and conname = 'chain_transactions_execution_mode_action_check'
  ) then
    raise exception 'Safe-executed intents are not distinguished from EOA ones';
  end if;

  if not exists (
    select 1
    from pg_indexes
    where
      schemaname = 'public'
      and indexname =
        'chain_transactions_one_wallet_assignment_intent_idx'
  ) then
    raise exception 'Missing one pending assignment intent invariant';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'milestone_submissions'
      and column_name = 'intent_status'
  ) then
    raise exception 'Missing milestone evidence intent lifecycle';
  end if;

  if not exists (
    select 1
    from pg_indexes
    where
      schemaname = 'public'
      and indexname = 'project_submissions_portfolio_commit_unique_idx'
  ) then
    raise exception 'Missing standalone portfolio evaluation uniqueness';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'project_submissions'
      and column_name = 'milestone_submission_id'
  ) then
    raise exception 'Missing canonical milestone evaluation binding';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'agreement_milestones'
      and column_name = 'acceptance_criteria'
  ) then
    raise exception 'Missing human-readable agreement acceptance criteria';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'agreement_offer_attachments_agreement_hash_key'
  ) then
    raise exception 'Missing idempotent canonical attachment key';
  end if;

  if not exists (
    select 1
    from pg_trigger
    where
      tgrelid = 'public.sponsors'::regclass
      and tgname = 'reset_sponsor_verification_on_identity_change'
      and not tgisinternal
  ) then
    raise exception 'Sponsor identity changes do not reset verification';
  end if;

  if exists (
    select 1
    from pg_policies
    where
      schemaname = 'storage'
      and tablename = 'objects'
      and policyname = 'Users upload own agreement attachments'
  ) then
    raise exception 'Clients can bypass canonical attachment registration';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'case_actions_chain_action_unique'
  ) then
    raise exception 'Missing idempotent dispute timeline key';
  end if;

  -- A plain UNIQUE on agreement_milestone_id would let one failed wallet intent
  -- block that milestone's dispute path forever, because the evidence route
  -- keeps the row and only marks intent_status = 'cancelled'.
  if exists (
    select 1
    from pg_constraint
    where
      conrelid = 'public.disputes'::regclass
      and contype = 'u'
      and pg_get_constraintdef(oid) = 'UNIQUE (agreement_milestone_id)'
  ) then
    raise exception 'A cancelled dispute intent permanently blocks its milestone';
  end if;

  if not exists (
    select 1
    from pg_indexes
    where
      schemaname = 'public'
      and indexname = 'disputes_one_live_per_milestone_idx'
  ) then
    raise exception 'Missing one live dispute per milestone invariant';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'disputes'
      and column_name = 'opened_chain_transaction_id'
      and is_nullable <> 'YES'
  ) then
    raise exception 'Dispute evidence cannot precede its wallet intent';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'private_offers'
      and column_name = 'total_amount'
      and numeric_scale = 18
  ) then
    raise exception 'Native ETH display amount precision is not preserved';
  end if;

  if to_regprocedure('public.claim_dispute_insight_job()') is null then
    raise exception 'Missing atomic sensitive dispute insight claim';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where
      conrelid = 'public.dispute_insight_jobs'::regclass
      and pg_get_constraintdef(oid) like '%paid_enterprise%'
  ) then
    raise exception 'Dispute AI queue does not prohibit Free Tier processing';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'dispute_ai_redactions'
      and column_name = 'redacted_text'
      and is_nullable = 'NO'
  ) then
    raise exception 'Missing explicit dispute AI redaction boundary';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where
      table_schema = 'public'
      and table_name = 'dispute_insight_jobs'
      and column_name = 'redaction_manifest'
      and is_nullable = 'NO'
  ) then
    raise exception 'Dispute insight input set is not frozen';
  end if;

  if has_table_privilege(
    'authenticated',
    'public.dispute_ai_redactions',
    'INSERT'
  ) then
    raise exception 'Authenticated users can bypass administrator redaction';
  end if;

  if not exists (
    select 1
    from pg_trigger
    where
      tgrelid = 'public.dispute_insight_results'::regclass
      and tgname = 'validate_dispute_insight_result'
      and not tgisinternal
  ) then
    raise exception 'Dispute insight evidence citations are not DB-validated';
  end if;

  -- The only writer of this table is a BYPASSRLS service_role, so "append-only"
  -- is a property of this trigger and of nothing else.
  if not exists (
    select 1
    from pg_trigger
    where
      tgrelid = 'public.sponsor_verification_actions'::regclass
      and tgname = 'guard_sponsor_verification_action_mutation'
      and not tgisinternal
  ) then
    raise exception 'Sponsor verification decisions are not append-only';
  end if;

  -- service_role bypasses RLS, so these two triggers are the only thing standing
  -- between an application bug and an agreement marked completed, or a milestone
  -- marked claimable, with nothing on chain behind it.
  if not exists (
    select 1
    from pg_trigger
    where
      tgrelid = 'public.agreements'::regclass
      and tgname = 'guard_agreement_state'
      and not tgisinternal
  ) then
    raise exception 'Agreement state has no chain authority guard';
  end if;

  if not exists (
    select 1
    from pg_trigger
    where
      tgrelid = 'public.agreement_milestones'::regclass
      and tgname = 'guard_agreement_milestone_state'
      and not tgisinternal
  ) then
    raise exception 'Milestone state has no chain authority guard';
  end if;
end;
$$;

-- Every worker and administrator RPC must be unreachable from a browser
-- credential. `revoke ... from public` is not enough on Supabase, which grants
-- EXECUTE to anon and authenticated by default privilege on function creation.
do $$
declare
  reachable text[];
begin
  select array_agg(
    signature || ' (' || granted_role || ')'
    order by signature, granted_role
  )
  into reachable
  from (
    values
      ('public.claim_dispute_insight_job()'),
      ('public.complete_dispute_insight_job(uuid,jsonb)'),
      ('public.fail_dispute_insight_job(uuid,text)'),
      ('public.claim_evaluation_job()'),
      ('public.complete_evaluation_job(uuid,uuid,jsonb)'),
      ('public.fail_evaluation_job(uuid,uuid,text)'),
      ('public.consume_wallet_link_nonce(uuid,uuid,text,text,bigint)'),
      ('public.register_wallet_link_failure(uuid,uuid)'),
      ('public.publish_developer_listing(uuid,uuid,text,text[],jsonb)'),
      ('public.review_developer_eligibility(uuid,uuid,text,text)'),
      ('public.review_sponsor_verification(uuid,uuid,text,text)')
  ) as guarded(signature)
  cross join (values ('anon'), ('authenticated')) as caller(granted_role)
  where
    to_regprocedure(guarded.signature) is not null
    and has_function_privilege(
      caller.granted_role,
      to_regprocedure(guarded.signature),
      'EXECUTE'
    );

  if reachable is not null then
    raise exception 'Privileged RPCs are callable from the browser: %',
      reachable;
  end if;

  -- Column privileges are checked on WHERE, not only on the select list, so a
  -- column-granted table cannot be filtered on an ungranted column. Anything the
  -- product filters through the anon-key client must be listed here, or the
  -- query fails with "permission denied for table ..." and -- because most call
  -- sites destructure only `data` -- looks exactly like "no rows".
  --
  -- These two are NOT granted on purpose: sponsors.user_id and
  -- developer_listings.developer_id stay private, and the pages that filter on
  -- them use the service-role client instead. The assertion pins that decision
  -- so a future grant, or a future page that reaches for the anon-key client,
  -- is a deliberate act rather than an accident.
  if has_column_privilege('authenticated', 'public.sponsors', 'user_id', 'SELECT') then
    raise exception 'sponsors.user_id is exposed to authenticated';
  end if;
  if has_column_privilege(
    'authenticated',
    'public.developer_listings',
    'developer_id',
    'SELECT'
  ) then
    raise exception 'developer_listings.developer_id is exposed to authenticated';
  end if;

  -- developers.user_id IS granted, and the role resolution in
  -- packages/auth/guards.ts filters on it through the RLS client.
  if not has_column_privilege(
    'authenticated',
    'public.developers',
    'user_id',
    'SELECT'
  ) then
    raise exception 'Developer role resolution cannot filter on developers.user_id';
  end if;

  -- The mirror image: five anon and authenticated SELECT policies evaluate this
  -- helper with the caller's own privileges, so revoking it silently empties
  -- every public Open RFP surface.
  if not has_function_privilege(
    'anon',
    'public.is_funded_public_challenge(uuid)',
    'EXECUTE'
  ) then
    raise exception 'Public Open RFP policies cannot evaluate their helper';
  end if;
end;
$$;

begin;

insert into auth.users (id, email)
values
  ('11111111-1111-4111-8111-111111111111', 'developer@example.com'),
  ('22222222-2222-4222-8222-222222222222', 'sponsor@example.com'),
  ('33333333-3333-4333-8333-333333333333', 'unrelated@example.com'),
  ('44444444-4444-4444-8444-444444444444', 'admin@example.com');

update public.users
set
  role = case id
    when '11111111-1111-4111-8111-111111111111' then 'developer'
    else 'sponsor'
  end,
  username = case id
    when '11111111-1111-4111-8111-111111111111' then 'developer'
    else 'sponsor'
  end
where id in (
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222'
);

update public.users
set role = 'admin', username = 'administrator'
where id = '44444444-4444-4444-8444-444444444444';

insert into public.developers (id, user_id, display_name)
values (
  '31111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  'Developer'
);

insert into public.sponsors (
  id,
  user_id,
  company_name,
  is_verified
) values (
  '32222222-2222-4222-8222-222222222222',
  '22222222-2222-4222-8222-222222222222',
  'Sponsor',
  true
);

savepoint sponsor_verification_reset;
update public.sponsors
set company_name = 'Changed Sponsor'
where id = '32222222-2222-4222-8222-222222222222';

do $$
begin
  if exists (
    select 1
    from public.sponsors
    where
      id = '32222222-2222-4222-8222-222222222222'
      and is_verified
  ) then
    raise exception 'Sponsor identity change retained stale verification';
  end if;
end;
$$;
rollback to savepoint sponsor_verification_reset;

insert into public.wallets (
  id,
  user_id,
  address,
  verified_at,
  is_primary
) values
  (
    '41111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    '0x1111111111111111111111111111111111111111',
    now(),
    true
  ),
  (
    '42222222-2222-4222-8222-222222222222',
    '22222222-2222-4222-8222-222222222222',
    '0x2222222222222222222222222222222222222222',
    now(),
    true
  );

insert into public.developer_eligibility (
  id,
  developer_id,
  policy_id,
  eligibility_kind,
  university_name,
  status,
  verified_at,
  eligible_until
) select
  '51111111-1111-4111-8111-111111111111',
  '31111111-1111-4111-8111-111111111111',
  policy.id,
  'student',
  'GIDAN University',
  'verified',
  now(),
  now() + interval '365 days'
from public.eligibility_policies as policy
where policy.is_active;

insert into public.developer_eligibility (
  id,
  developer_id,
  policy_id,
  eligibility_kind,
  university_name,
  status
) select
  '51222222-2222-4222-8222-222222222222',
  '31111111-1111-4111-8111-111111111111',
  policy.id,
  'student',
  'GIDAN University',
  'pending'
from public.eligibility_policies as policy
where policy.is_active;

insert into public.challenges (
  id,
  sponsor_id,
  title,
  description,
  start_at,
  deadline_at,
  status
) values (
  '61111111-1111-4111-8111-111111111111',
  '32222222-2222-4222-8222-222222222222',
  'Open RFP',
  'Funded Open RFP',
  now(),
  now() + interval '90 days',
  'scheduled'
), (
  '61222222-2222-4222-8222-222222222222',
  '32222222-2222-4222-8222-222222222222',
  'Draft Open RFP',
  'Not funded yet',
  now(),
  now() + interval '90 days',
  'scheduled'
);

insert into public.challenge_quests (
  id,
  challenge_id,
  title,
  description
) values (
  '62111111-1111-4111-8111-111111111111',
  '61111111-1111-4111-8111-111111111111',
  'Quest',
  'Quest description'
);

insert into public.quest_applications (
  id,
  challenge_quest_id,
  developer_id,
  eligibility_snapshot_id,
  developer_wallet_id,
  proposal,
  schedule
) values (
  '71111111-1111-4111-8111-111111111111',
  '62111111-1111-4111-8111-111111111111',
  '31111111-1111-4111-8111-111111111111',
  '51111111-1111-4111-8111-111111111111',
  '41111111-1111-4111-8111-111111111111',
  'A concrete implementation proposal.',
  'Four weeks'
);

insert into public.private_offers (
  id,
  sponsor_id,
  developer_id,
  title,
  description,
  deliverable,
  acceptance_criteria,
  total_amount,
  currency,
  start_at,
  deadline_at,
  response_deadline_at,
  status
) values (
  '82222222-2222-4222-8222-222222222222',
  '32222222-2222-4222-8222-222222222222',
  '31111111-1111-4111-8111-111111111111',
  'Unfunded direct offer',
  'Private until escrow funding is confirmed',
  'Deliverable',
  'Acceptance criteria',
  0.001,
  'ETH',
  now() + interval '30 days',
  now() + interval '60 days',
  now() + interval '14 days',
  'funding'
);

insert into public.agreements (
  id,
  source_type,
  challenge_quest_id,
  selected_application_id,
  sponsor_id,
  developer_id,
  sponsor_wallet_id,
  developer_wallet_id,
  listing_nonce,
  canonical_listing,
  canonical_listing_json,
  listing_terms_hash,
  agreement_nonce,
  canonical_agreement,
  canonical_agreement_json,
  agreement_terms_hash,
  dojang_verifier_address,
  dojang_attester_id,
  dojang_assurance_label,
  selection_deadline_at,
  acceptance_deadline_at,
  state,
  funded_at
) values (
  '81111111-1111-4111-8111-111111111111',
  'open_rfp',
  '62111111-1111-4111-8111-111111111111',
  '71111111-1111-4111-8111-111111111111',
  '32222222-2222-4222-8222-222222222222',
  '31111111-1111-4111-8111-111111111111',
  '42222222-2222-4222-8222-222222222222',
  '41111111-1111-4111-8111-111111111111',
  '91111111-1111-4111-8111-111111111111',
  '{"schema":"gidan.listing.v1"}',
  '{"schema":"gidan.listing.v1"}',
  '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  '92222222-2222-4222-8222-222222222222',
  '{"schema":"gidan.agreement.v1"}',
  '{"schema":"gidan.agreement.v1"}',
  '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  '0xd5077b67dcb56cac8b270c7788fc3e6ee03f17b9',
  '0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678',
  'testnet_faucet',
  now() + interval '30 days',
  now() + interval '14 days',
  'assigned',
  now()
);

insert into public.agreements (
  id,
  source_type,
  private_offer_id,
  sponsor_id,
  developer_id,
  sponsor_wallet_id,
  developer_wallet_id,
  listing_nonce,
  canonical_listing,
  canonical_listing_json,
  listing_terms_hash,
  agreement_nonce,
  canonical_agreement,
  canonical_agreement_json,
  agreement_terms_hash,
  dojang_verifier_address,
  dojang_attester_id,
  dojang_assurance_label,
  selection_deadline_at,
  acceptance_deadline_at,
  state
) values (
  '83333333-3333-4333-8333-333333333333',
  'direct_offer',
  '82222222-2222-4222-8222-222222222222',
  '32222222-2222-4222-8222-222222222222',
  '31111111-1111-4111-8111-111111111111',
  '42222222-2222-4222-8222-222222222222',
  '41111111-1111-4111-8111-111111111111',
  '94444444-4444-4444-8444-444444444444',
  '{"schema":"gidan.listing.v2","attachments":[]}',
  '{"attachments":[],"schema":"gidan.listing.v2"}',
  '0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  '95555555-5555-4555-8555-555555555555',
  '{"schema":"gidan.agreement.v1"}',
  '{"schema":"gidan.agreement.v1"}',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
  '0xd5077b67dcb56cac8b270c7788fc3e6ee03f17b9',
  '0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678',
  'testnet_faucet',
  now() + interval '30 days',
  now() + interval '14 days',
  'draft'
);

insert into public.agreement_milestones (
  id,
  agreement_id,
  milestone_index,
  title,
  amount_atomic,
  due_at,
  grace_period_seconds,
  review_period_seconds,
  acceptance_criteria_hash
) values (
  'a1111111-1111-4111-8111-111111111111',
  '81111111-1111-4111-8111-111111111111',
  0,
  'Milestone',
  1000000000000000,
  now() + interval '60 days',
  86400,
  172800,
  '0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
);

insert into public.agreement_milestones (
  id,
  agreement_id,
  milestone_index,
  title,
  amount_atomic,
  due_at,
  grace_period_seconds,
  review_period_seconds,
  acceptance_criteria_hash
) values (
  'a8222222-2222-4222-8222-222222222222',
  '83333333-3333-4333-8333-333333333333',
  0,
  'Private milestone',
  1000000000000000,
  now() + interval '60 days',
  86400,
  172800,
  '0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
);

insert into public.agreement_offer_attachments (
  id,
  agreement_id,
  uploaded_by_user_id,
  file_name,
  content_type,
  file_size,
  storage_path,
  content_sha256
) values (
  'a8333333-3333-4333-8333-333333333333',
  '83333333-3333-4333-8333-333333333333',
  '22222222-2222-4222-8222-222222222222',
  'requirements.pdf',
  'application/pdf',
  1024,
  '22222222-2222-4222-8222-222222222222/requirements.pdf',
  'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
);

insert into public.github_accounts (
  id,
  user_id,
  github_user_id,
  github_username,
  profile_url
) values (
  'a2111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  12345,
  'developer',
  'https://github.com/developer'
);

insert into public.github_repositories (
  id,
  user_id,
  github_repository_id,
  full_name,
  repository_url,
  default_branch
) values (
  'a3111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  54321,
  'developer/project',
  'https://github.com/developer/project',
  'main'
);

insert into public.project_submissions (
  id,
  developer_id,
  github_repository_id,
  commit_sha
) values (
  'a4111111-1111-4111-8111-111111111111',
  '31111111-1111-4111-8111-111111111111',
  'a3111111-1111-4111-8111-111111111111',
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
);

insert into public.evaluation_jobs (
  id,
  submission_id,
  model,
  prompt_version
) values (
  'a5111111-1111-4111-8111-111111111111',
  'a4111111-1111-4111-8111-111111111111',
  'gemini-2.5-flash',
  'gemini-qualitative-v1'
);

insert into public.disputes (
  id,
  agreement_milestone_id,
  opened_by_user_id,
  opener_role,
  reason_code,
  statement,
  evidence_hash
) values (
  'c1111111-1111-4111-8111-111111111111',
  'a1111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  'developer',
  1,
  'A private dispute statement that must not be sent to AI.',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
);

insert into public.dispute_ai_redactions (
  id,
  dispute_id,
  prepared_by_admin_user_id,
  title,
  evidence_type,
  redacted_text,
  content_sha256
) values (
  'c2111111-1111-4111-8111-111111111111',
  'c1111111-1111-4111-8111-111111111111',
  '44444444-4444-4444-8444-444444444444',
  'Redacted timeline',
  'timeline',
  'A milestone submission was recorded before the deadline.',
  'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
);

insert into public.dispute_insight_jobs (
  id,
  dispute_id,
  requested_by_admin_user_id,
  model,
  prompt_version,
  processing_tier,
  redaction_manifest
) values (
  'c3111111-1111-4111-8111-111111111111',
  'c1111111-1111-4111-8111-111111111111',
  '44444444-4444-4444-8444-444444444444',
  'gemini-2.5-flash',
  'gidan.dispute-insight.v1',
  'paid_enterprise',
  '[{
    "id": "c2111111-1111-4111-8111-111111111111",
    "contentSha256":
      "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
  }]'::jsonb
);

insert into public.wallet_link_nonces (
  id,
  user_id,
  address,
  nonce_hash,
  message,
  domain,
  uri,
  issued_at,
  expires_at
) values (
  'b1111111-1111-4111-8111-111111111111',
  '11111111-1111-4111-8111-111111111111',
  '0x1111111111111111111111111111111111111111',
  'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
  'Stored SIWE message',
  'gidan.example',
  'https://gidan.example/developer/wallet',
  now(),
  now() + interval '5 minutes'
);

-- Agreement and milestone state authority, both directions. The guard is
-- worthless if it lets an arbitrary write through, and actively harmful if it
-- blocks the indexer, so assert each separately.
--
-- The fixture agreement is not bound to an escrow yet. Binding is what
-- prepareAndStoreAgreementAction does before the first wallet intent, and it
-- does not touch state, so the guard trigger does not fire here.
insert into public.blockchain_contracts (
  id,
  chain_id,
  name,
  version,
  address,
  is_active,
  deployed_block_number
) values (
  'c1111111-1111-4111-8111-111111111111',
  91342,
  'GidanMilestoneEscrowV1',
  '1',
  '0x00000000000000000000000000000000000000aa',
  true,
  1
);

update public.agreements
set
  onchain_agreement_id =
    '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  contract_id = 'c1111111-1111-4111-8111-111111111111'
where id = '81111111-1111-4111-8111-111111111111';

do $$
begin
  begin
    update public.agreements
    set state = 'completed'
    where id = '81111111-1111-4111-8111-111111111111';
    raise exception
      'service_role completed an agreement with no confirmed escrow event';
  exception when check_violation then
    null;
  end;

  begin
    update public.agreement_milestones
    set state = 'claimable'
    where id = 'a1111111-1111-4111-8111-111111111111';
    raise exception
      'service_role made a milestone claimable with no confirmed escrow event';
  exception when check_violation then
    null;
  end;
end;
$$;

insert into public.chain_transactions (
  id,
  contract_id,
  chain_id,
  action,
  from_address,
  to_address,
  asset_type,
  amount_atomic,
  token_decimals,
  status,
  transaction_hash,
  agreement_id,
  intent_nonce
) values (
  'c2111111-1111-4111-8111-111111111111',
  'c1111111-1111-4111-8111-111111111111',
  91342,
  'approve_milestone',
  '0x2222222222222222222222222222222222222222',
  '0x00000000000000000000000000000000000000aa',
  'native',
  1000000000000000,
  18,
  'confirmed',
  '0x1111111111111111111111111111111111111111111111111111111111111111',
  '81111111-1111-4111-8111-111111111111',
  'c3111111-1111-4111-8111-111111111111'
);

-- runGiwaIndexer persists the event first and projects afterwards, so this is
-- the exact ordering the guard has to accept.
insert into public.chain_events (
  chain_transaction_id,
  chain_id,
  transaction_hash,
  contract_address,
  event_name,
  log_index,
  block_number,
  block_hash,
  decoded_payload,
  finality_status
) values (
  'c2111111-1111-4111-8111-111111111111',
  91342,
  '0x1111111111111111111111111111111111111111111111111111111111111111',
  '0x00000000000000000000000000000000000000aa',
  'MilestoneApproved',
  0,
  10,
  '0x2222222222222222222222222222222222222222222222222222222222222222',
  '{"agreementId":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","milestoneIndex":0}'::jsonb,
  'confirmed'
);

do $$
declare
  projected text;
begin
  update public.agreement_milestones
  set state = 'claimable'
  where id = 'a1111111-1111-4111-8111-111111111111'
  returning state into projected;
  if projected is distinct from 'claimable' then
    raise exception 'Indexer milestone projection did not apply';
  end if;
exception when check_violation then
  raise exception
    'The state guard blocks the indexer milestone projection';
end;
$$;

do $$
begin
  -- Right agreement, wrong event: MilestoneApproved cannot justify 'resolved'.
  update public.agreement_milestones
  set state = 'resolved'
  where id = 'a1111111-1111-4111-8111-111111111111';
  raise exception 'A MilestoneApproved event justified a resolved milestone';
exception when check_violation then
  null;
end;
$$;

-- A reorged event must confer nothing, so store it as removed first and only
-- then reinstate it. Testing it in this order avoids having to walk the
-- agreement backwards through states no event justifies.
insert into public.chain_events (
  chain_transaction_id,
  chain_id,
  transaction_hash,
  contract_address,
  event_name,
  log_index,
  block_number,
  block_hash,
  decoded_payload,
  finality_status,
  removed_at
) values (
  'c2111111-1111-4111-8111-111111111111',
  91342,
  '0x1111111111111111111111111111111111111111111111111111111111111111',
  '0x00000000000000000000000000000000000000aa',
  'AgreementCompleted',
  1,
  11,
  '0x2222222222222222222222222222222222222222222222222222222222222222',
  '{"agreementId":"0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}'::jsonb,
  'removed',
  now()
);

do $$
begin
  update public.agreements
  set state = 'completed'
  where id = '81111111-1111-4111-8111-111111111111';
  raise exception 'A removed chain event granted state authority';
exception when check_violation then
  null;
end;
$$;

update public.chain_events
set finality_status = 'confirmed', removed_at = null
where event_name = 'AgreementCompleted';

do $$
declare
  projected text;
begin
  update public.agreements
  set state = 'completed', completed_at = now()
  where id = '81111111-1111-4111-8111-111111111111'
  returning state into projected;
  if projected is distinct from 'completed' then
    raise exception 'Indexer agreement projection did not apply';
  end if;
exception when check_violation then
  raise exception 'The state guard blocks the indexer agreement projection';
end;
$$;

set local role service_role;

do $$
declare
  linked_wallet_id uuid;
  replayed_wallet_id uuid;
  claimed_job_id uuid;
  duplicate_job_id uuid;
  claimed_insight_job_id uuid;
  duplicate_insight_job_id uuid;
  evaluation_completed boolean;
  insight_completed boolean;
  eligibility_reviewed boolean;
begin
  select public.consume_wallet_link_nonce(
    'b1111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    '0x1111111111111111111111111111111111111111',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    91342
  ) into linked_wallet_id;

  if linked_wallet_id is null then
    raise exception 'Valid SIWE nonce was not consumed';
  end if;

  select public.consume_wallet_link_nonce(
    'b1111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    '0x1111111111111111111111111111111111111111',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
    91342
  ) into replayed_wallet_id;

  if replayed_wallet_id is not null then
    raise exception 'SIWE nonce replay was accepted';
  end if;

  select claim.id
  into claimed_job_id
  from public.claim_evaluation_job() as claim;
  if claimed_job_id <> 'a5111111-1111-4111-8111-111111111111' then
    raise exception 'Queued evaluation job was not claimed atomically';
  end if;

  select claim.id
  into duplicate_job_id
  from public.claim_evaluation_job() as claim;
  if duplicate_job_id is not null then
    raise exception 'Running evaluation job was claimed twice';
  end if;

  select public.complete_evaluation_job(
    claimed_job_id,
    'a4111111-1111-4111-8111-111111111111',
    '{
      "overall_score": 84,
      "code_quality_score": 85,
      "completeness_score": 86,
      "documentation_score": 80,
      "testing_score": 82,
      "activity_reliability_score": 90,
      "summary": "Evidence-bound evaluation",
      "strengths": [],
      "risks": [],
      "evidence_summary": {},
      "raw_response": {}
    }'::jsonb
  ) into evaluation_completed;
  if not evaluation_completed then
    raise exception 'Claimed evaluation job was not completed atomically';
  end if;

  select claim.id
  into claimed_insight_job_id
  from public.claim_dispute_insight_job() as claim;
  if claimed_insight_job_id <>
    'c3111111-1111-4111-8111-111111111111'
  then
    raise exception 'Queued dispute insight job was not claimed atomically';
  end if;

  select claim.id
  into duplicate_insight_job_id
  from public.claim_dispute_insight_job() as claim;
  if duplicate_insight_job_id is not null then
    raise exception 'Running dispute insight job was claimed twice';
  end if;

  select public.complete_dispute_insight_job(
    claimed_insight_job_id,
    '{
      "version": "gidan.dispute-insight-result.v1",
      "promptVersion": "gidan.dispute-insight.v1",
      "provider": "gemini",
      "model": "gemini-2.5-flash",
      "summary": "Redacted evidence summary",
      "facts": [{
        "statement": "A submission was recorded.",
        "evidenceIds": [
          "c2111111-1111-4111-8111-111111111111"
        ]
      }],
      "uncertainties": [{
        "statement": "Human review remains required.",
        "evidenceIds": [
          "c2111111-1111-4111-8111-111111111111"
        ]
      }],
      "evidenceReferences": [
        "c2111111-1111-4111-8111-111111111111"
      ],
      "isNonBinding": true,
      "rawResponse": {}
    }'::jsonb
  ) into insight_completed;
  if not insight_completed then
    raise exception 'Dispute insight completion was not atomic';
  end if;

  select public.review_developer_eligibility(
    '44444444-4444-4444-8444-444444444444',
    '51222222-2222-4222-8222-222222222222',
    'rejected',
    'Insufficient evidence'
  ) into eligibility_reviewed;
  if not eligibility_reviewed then
    raise exception 'Administrator eligibility decision was not applied';
  end if;
end;
$$;

reset role;

do $$
begin
  if not exists (
    select 1
    from public.evaluation_jobs as job
    join public.project_submissions as submission
      on submission.id = job.submission_id
    where
      job.id = 'a5111111-1111-4111-8111-111111111111'
      and job.status = 'succeeded'
      and submission.status = 'review_required'
  ) then
    raise exception 'Evaluation completion left partial state';
  end if;

  if not exists (
    select 1
    from public.dispute_insight_jobs as job
    join public.dispute_insight_results as result
      on result.job_id = job.id
    join public.disputes as dispute
      on dispute.id = job.dispute_id
    where
      job.id = 'c3111111-1111-4111-8111-111111111111'
      and job.status = 'succeeded'
      and result.is_non_binding
      and dispute.ai_summary ->> 'isNonBinding' = 'true'
  ) then
    raise exception 'Dispute insight completion left partial state';
  end if;

  if not exists (
    select 1
    from public.eligibility_review_actions as action
    where
      action.eligibility_id =
        '51222222-2222-4222-8222-222222222222'
      and action.decision = 'rejected'
  ) then
    raise exception 'Eligibility review history was not appended';
  end if;
end;
$$;

insert into public.wallet_verification_snapshots (
  id,
  wallet_id,
  verifier_address,
  attester_id,
  assurance_label,
  is_verified,
  observed_block_number
) values (
  'a6111111-1111-4111-8111-111111111111',
  '41111111-1111-4111-8111-111111111111',
  '0xd5077b67dcb56cac8b270c7788fc3e6ee03f17b9',
  '0xaa92f8c143657dde575de430aecaea6ca91f2e6072339b16932d426895d8d678',
  'testnet_faucet',
  true,
  1234
);

set local role service_role;

do $$
declare
  published_listing_id uuid;
begin
  select public.publish_developer_listing(
    '11111111-1111-4111-8111-111111111111',
    'a4111111-1111-4111-8111-111111111111',
    'Evidence-bound developer',
    array['Solidity', 'TypeScript'],
    '[
      "display_name",
      "github_username",
      "repository",
      "commit_sha",
      "skills",
      "evaluation",
      "wallet_address",
      "dojang_assurance"
    ]'::jsonb
  ) into published_listing_id;

  if published_listing_id is null then
    raise exception 'Eligible, verified developer was not published';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '11111111-1111-4111-8111-111111111111',
  true
);

do $$
declare
  own_application_count integer;
  visible_agreement_count integer;
  visible_milestone_count integer;
  visible_offer_count integer;
  visible_attachment_count integer;
begin
  select count(*) into own_application_count
  from public.quest_applications;
  if own_application_count <> 1 then
    raise exception 'Developer cannot read own application';
  end if;

  select count(*) into visible_agreement_count
  from public.agreements;
  if visible_agreement_count <> 1 then
    raise exception 'Developer visibility is not gated by escrow funding';
  end if;

  select count(*) into visible_milestone_count
  from public.agreement_milestones;
  if visible_milestone_count <> 1 then
    raise exception 'Unfunded milestone leaked to the developer';
  end if;

  select count(*) into visible_offer_count
  from public.private_offers;
  if visible_offer_count <> 0 then
    raise exception 'Unfunded direct offer leaked to the developer';
  end if;

  select count(*) into visible_attachment_count
  from public.agreement_offer_attachments;
  if visible_attachment_count <> 0 then
    raise exception 'Unfunded attachment leaked to the developer';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '22222222-2222-4222-8222-222222222222',
  true
);

do $$
declare
  applicant_count integer;
  sponsor_agreement_count integer;
  sponsor_offer_count integer;
  sponsor_attachment_count integer;
begin
  select count(*) into applicant_count
  from public.quest_applications;
  if applicant_count <> 1 then
    raise exception 'Owning sponsor cannot read applicant';
  end if;

  select count(*) into sponsor_agreement_count
  from public.agreements;
  if sponsor_agreement_count <> 2 then
    raise exception 'Owning sponsor cannot read all agreements';
  end if;

  select count(*) into sponsor_offer_count
  from public.private_offers;
  if sponsor_offer_count <> 1 then
    raise exception 'Owning sponsor cannot read unfunded direct offer';
  end if;

  select count(*) into sponsor_attachment_count
  from public.agreement_offer_attachments;
  if sponsor_attachment_count <> 1 then
    raise exception 'Owning sponsor cannot read canonical attachment';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '33333333-3333-4333-8333-333333333333',
  true
);

do $$
declare
  private_application_count integer;
  private_agreement_count integer;
begin
  select count(*) into private_application_count
  from public.quest_applications;
  if private_application_count <> 0 then
    raise exception 'Unrelated user can read a private application';
  end if;

  select count(*) into private_agreement_count
  from public.agreements;
  if private_agreement_count <> 0 then
    raise exception 'Unrelated user can read a private agreement';
  end if;
end;
$$;

reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);

do $$
declare
  public_challenge_count integer;
  public_developer_count integer;
begin
  select count(*) into public_challenge_count
  from public.challenges;
  if public_challenge_count <> 1 then
    raise exception 'Funded Open RFP is not publicly readable';
  end if;

  select count(*) into public_developer_count
  from public.public_developer_listings;
  if public_developer_count <> 1 then
    raise exception 'Evidence-bound developer listing is not public';
  end if;
end;
$$;

rollback;
