-- GIDAN public challenges, private offers, milestones, and product-level
-- payment state. GIWA transaction details are added in a later migration.

create table public.challenges (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid references public.sponsors(id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  description text not null,
  start_at timestamptz not null,
  deadline_at timestamptz not null,
  status text not null default 'scheduled' check (
    status in ('scheduled', 'in_progress', 'completed', 'cancelled')
  ),
  track text,
  primary_language text,
  github_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (deadline_at > start_at)
);

create table public.challenge_images (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  image_url text not null,
  alt_text text,
  caption text,
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  unique (challenge_id, sort_order)
);

create table public.challenge_links (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  label text not null,
  url text not null,
  link_type text not null default 'other' check (
    link_type in ('github', 'docs', 'reference', 'demo', 'other')
  ),
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  unique (challenge_id, sort_order)
);

create table public.challenge_quests (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  description text not null,
  status text not null default 'scheduled' check (
    status in ('scheduled', 'in_progress', 'completed', 'cancelled')
  ),
  reward_amount numeric(20, 2) check (
    reward_amount is null or reward_amount >= 0
  ),
  reward_currency text not null default 'KRW' check (
    reward_currency = upper(reward_currency)
    and char_length(reward_currency) between 2 and 12
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.challenge_milestones (
  id uuid primary key default gen_random_uuid(),
  challenge_quest_id uuid not null
    references public.challenge_quests(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  description text,
  milestone_order integer not null check (milestone_order > 0),
  due_at timestamptz,
  status text not null default 'pending' check (
    status in ('pending', 'in_review', 'verified', 'rejected')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (challenge_quest_id, milestone_order)
);

create table public.challenge_participations (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  developer_id uuid not null references public.developers(id) on delete cascade,
  status text not null default 'active' check (
    status in ('active', 'completed', 'withdrawn')
  ),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (challenge_id, developer_id)
);

create table public.private_offers (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id) on delete restrict,
  developer_id uuid not null references public.developers(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 160),
  description text not null,
  deliverable text not null,
  acceptance_criteria text not null,
  total_amount numeric(20, 2) not null check (total_amount > 0),
  currency text not null default 'KRW' check (
    currency = upper(currency)
    and char_length(currency) between 2 and 12
  ),
  start_at timestamptz not null,
  deadline_at timestamptz not null,
  response_deadline_at timestamptz,
  status text not null default 'draft' check (
    status in (
      'draft',
      'sent',
      'accepted',
      'rejected',
      'funding',
      'in_progress',
      'completed',
      'cancelled'
    )
  ),
  sponsor_message text,
  developer_message text,
  rejection_reason text,
  sent_at timestamptz,
  accepted_at timestamptz,
  rejected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (deadline_at > start_at),
  check (
    response_deadline_at is null
    or response_deadline_at <= start_at
  )
);

create table public.private_offer_milestones (
  id uuid primary key default gen_random_uuid(),
  private_offer_id uuid not null
    references public.private_offers(id) on delete cascade,
  milestone_order integer not null check (milestone_order > 0),
  title text not null check (char_length(title) between 1 and 160),
  description text,
  amount numeric(20, 2) not null check (amount > 0),
  currency text not null default 'KRW' check (
    currency = upper(currency)
    and char_length(currency) between 2 and 12
  ),
  due_at timestamptz,
  payment_condition text not null,
  status text not null default 'pending' check (
    status in ('pending', 'in_review', 'verified', 'rejected')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (private_offer_id, milestone_order)
);

create table public.private_offer_responses (
  id uuid primary key default gen_random_uuid(),
  private_offer_id uuid not null unique
    references public.private_offers(id) on delete cascade,
  developer_id uuid not null references public.developers(id) on delete restrict,
  response text not null check (response in ('accepted', 'rejected')),
  message text,
  created_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  challenge_quest_id uuid
    references public.challenge_quests(id) on delete restrict,
  private_offer_milestone_id uuid
    references public.private_offer_milestones(id) on delete restrict,
  sponsor_id uuid not null references public.sponsors(id) on delete restrict,
  developer_id uuid references public.developers(id) on delete restrict,
  amount numeric(20, 2) not null check (amount > 0),
  currency text not null check (
    currency = upper(currency)
    and char_length(currency) between 2 and 12
  ),
  status text not null default 'planned' check (
    status in (
      'planned',
      'escrow_pending',
      'escrowed',
      'approved',
      'release_pending',
      'released',
      'refund_pending',
      'refunded',
      'failed'
    )
  ),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    num_nonnulls(challenge_quest_id, private_offer_milestone_id) = 1
  )
);

create index challenges_status_deadline_idx
  on public.challenges (status, deadline_at);

create index challenges_sponsor_created_at_idx
  on public.challenges (sponsor_id, created_at desc);

create index challenge_quests_challenge_status_idx
  on public.challenge_quests (challenge_id, status);

create index challenge_participations_developer_status_idx
  on public.challenge_participations (developer_id, status);

create index private_offers_sponsor_status_idx
  on public.private_offers (sponsor_id, status, created_at desc);

create index private_offers_developer_status_idx
  on public.private_offers (developer_id, status, created_at desc);

create index private_offer_milestones_offer_status_idx
  on public.private_offer_milestones (private_offer_id, status);

create index payments_sponsor_status_idx
  on public.payments (sponsor_id, status, created_at desc);

create index payments_developer_status_idx
  on public.payments (developer_id, status, created_at desc);

create trigger set_challenges_updated_at
before update on public.challenges
for each row execute function public.set_updated_at();

create trigger set_challenge_quests_updated_at
before update on public.challenge_quests
for each row execute function public.set_updated_at();

create trigger set_challenge_milestones_updated_at
before update on public.challenge_milestones
for each row execute function public.set_updated_at();

create trigger set_challenge_participations_updated_at
before update on public.challenge_participations
for each row execute function public.set_updated_at();

create trigger set_private_offers_updated_at
before update on public.private_offers
for each row execute function public.set_updated_at();

create trigger set_private_offer_milestones_updated_at
before update on public.private_offer_milestones
for each row execute function public.set_updated_at();

create trigger set_payments_updated_at
before update on public.payments
for each row execute function public.set_updated_at();

comment on table public.payments is
  'Product-level settlement state. GIWA transactions and events are stored separately.';
