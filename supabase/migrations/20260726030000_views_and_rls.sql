-- GIDAN Data API exposure and row-level authorization.
-- Sensitive workflow transitions are performed by trusted server routes using
-- the Supabase secret key, never directly by browser clients.

alter table public.users enable row level security;
alter table public.developers enable row level security;
alter table public.sponsors enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_images enable row level security;
alter table public.challenge_links enable row level security;
alter table public.challenge_quests enable row level security;
alter table public.challenge_milestones enable row level security;
alter table public.challenge_participations enable row level security;
alter table public.private_offers enable row level security;
alter table public.private_offer_milestones enable row level security;
alter table public.private_offer_responses enable row level security;
alter table public.payments enable row level security;

revoke all on table public.users from anon, authenticated;
revoke all on table public.developers from anon, authenticated;
revoke all on table public.sponsors from anon, authenticated;
revoke all on table public.challenges from anon, authenticated;
revoke all on table public.challenge_images from anon, authenticated;
revoke all on table public.challenge_links from anon, authenticated;
revoke all on table public.challenge_quests from anon, authenticated;
revoke all on table public.challenge_milestones from anon, authenticated;
revoke all on table public.challenge_participations from anon, authenticated;
revoke all on table public.private_offers from anon, authenticated;
revoke all on table public.private_offer_milestones from anon, authenticated;
revoke all on table public.private_offer_responses from anon, authenticated;
revoke all on table public.payments from anon, authenticated;

grant usage on schema public to anon, authenticated;

grant select on table public.users to authenticated;

grant select on table public.developers to authenticated;
grant insert (user_id, display_name, bio, avatar_url, skills)
  on table public.developers to authenticated;
grant update (display_name, bio, avatar_url, skills)
  on table public.developers to authenticated;

grant select (
  id,
  company_name,
  badge_text,
  logo_url,
  is_verified,
  created_at
) on table public.sponsors to anon, authenticated;
grant insert (
  user_id,
  company_name,
  contact_email,
  badge_text,
  logo_url
) on table public.sponsors to authenticated;
grant update (
  company_name,
  contact_email,
  badge_text,
  logo_url
) on table public.sponsors to authenticated;

grant select on table public.challenges to anon, authenticated;
grant select on table public.challenge_images to anon, authenticated;
grant select on table public.challenge_links to anon, authenticated;
grant select on table public.challenge_quests to anon, authenticated;
grant select on table public.challenge_milestones to anon, authenticated;

grant select on table public.challenge_participations to authenticated;
grant insert (challenge_id, developer_id)
  on table public.challenge_participations to authenticated;
grant update (status)
  on table public.challenge_participations to authenticated;

grant select on table public.private_offers to authenticated;
grant select on table public.private_offer_milestones to authenticated;
grant select on table public.private_offer_responses to authenticated;
grant select on table public.payments to authenticated;

create policy "Users can read own account"
on public.users
for select
to authenticated
using (id = (select auth.uid()));

create policy "Developers can read own profile"
on public.developers
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "Developers can create own profile"
on public.developers
for insert
to authenticated
with check (user_id = (select auth.uid()));

create policy "Developers can update own profile"
on public.developers
for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy "Public can read sponsor directory"
on public.sponsors
for select
to anon, authenticated
using (true);

create policy "Sponsors can create own profile"
on public.sponsors
for insert
to authenticated
with check (user_id = (select auth.uid()));

create policy "Sponsors can update own profile"
on public.sponsors
for update
to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

create policy "Public can read challenges"
on public.challenges
for select
to anon, authenticated
using (true);

create policy "Public can read challenge images"
on public.challenge_images
for select
to anon, authenticated
using (true);

create policy "Public can read challenge links"
on public.challenge_links
for select
to anon, authenticated
using (true);

create policy "Public can read challenge quests"
on public.challenge_quests
for select
to anon, authenticated
using (true);

create policy "Public can read challenge milestones"
on public.challenge_milestones
for select
to anon, authenticated
using (true);

create policy "Developers can read own participations"
on public.challenge_participations
for select
to authenticated
using (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create policy "Developers can join challenges"
on public.challenge_participations
for insert
to authenticated
with check (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create policy "Developers can update own participations"
on public.challenge_participations
for update
to authenticated
using (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
)
with check (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create policy "Offer parties can read private offers"
on public.private_offers
for select
to authenticated
using (
  sponsor_id in (
    select sponsor.id
    from public.sponsors as sponsor
    where sponsor.user_id = (select auth.uid())
  )
  or developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create policy "Offer parties can read milestones"
on public.private_offer_milestones
for select
to authenticated
using (
  private_offer_id in (
    select offer.id
    from public.private_offers as offer
    where offer.sponsor_id in (
      select sponsor.id
      from public.sponsors as sponsor
      where sponsor.user_id = (select auth.uid())
    )
    or offer.developer_id in (
      select developer.id
      from public.developers as developer
      where developer.user_id = (select auth.uid())
    )
  )
);

create policy "Offer parties can read responses"
on public.private_offer_responses
for select
to authenticated
using (
  private_offer_id in (
    select offer.id
    from public.private_offers as offer
    where offer.sponsor_id in (
      select sponsor.id
      from public.sponsors as sponsor
      where sponsor.user_id = (select auth.uid())
    )
    or offer.developer_id in (
      select developer.id
      from public.developers as developer
      where developer.user_id = (select auth.uid())
    )
  )
);

create policy "Payment parties can read settlements"
on public.payments
for select
to authenticated
using (
  sponsor_id in (
    select sponsor.id
    from public.sponsors as sponsor
    where sponsor.user_id = (select auth.uid())
  )
  or developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create or replace view public.public_challenge_summaries
with (security_invoker = true)
as
select
  challenge.id,
  challenge.title,
  challenge.description,
  challenge.start_at,
  challenge.deadline_at,
  challenge.status,
  case
    when challenge.deadline_at < now()
      and challenge.status = 'in_progress'
      then 'expired'
    else challenge.status
  end as display_status,
  challenge.track,
  challenge.primary_language,
  challenge.github_url,
  challenge.created_at,
  sponsor.id as sponsor_id,
  sponsor.company_name as sponsor_name,
  sponsor.badge_text as sponsor_badge_text,
  sponsor.logo_url as sponsor_logo_url,
  sponsor.is_verified as sponsor_is_verified
from public.challenges as challenge
left join public.sponsors as sponsor
  on sponsor.id = challenge.sponsor_id;

create or replace view public.public_sponsor_profiles
with (security_invoker = true)
as
select
  sponsor.id,
  sponsor.company_name,
  sponsor.badge_text,
  sponsor.logo_url,
  sponsor.is_verified,
  sponsor.created_at
from public.sponsors as sponsor;

grant select on table public.public_challenge_summaries
  to anon, authenticated;

grant select on table public.public_sponsor_profiles
  to anon, authenticated;

comment on view public.public_challenge_summaries is
  'Public challenge cards with safe sponsor fields and derived expiry state.';
