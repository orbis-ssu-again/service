-- Make the sponsor verification audit trail append-only in the database.
--
-- 20260728080000 line 107 already installs exactly this guard on
-- dispute_ai_redactions. sponsor_verification_actions was documented as
-- "append-only administrator decisions" but nothing enforced it: the only writer
-- is a BYPASSRLS service_role, so the property was a convention, and a
-- convention is not an audit trail.

create or replace function private.guard_sponsor_verification_action_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Sponsor verification decisions are append-only'
    using errcode = '23514';
end;
$$;

revoke all on function private.guard_sponsor_verification_action_mutation()
  from public, anon, authenticated;

drop trigger if exists guard_sponsor_verification_action_mutation
  on public.sponsor_verification_actions;
create trigger guard_sponsor_verification_action_mutation
before update or delete on public.sponsor_verification_actions
for each row
execute function private.guard_sponsor_verification_action_mutation();

comment on function private.guard_sponsor_verification_action_mutation() is
  'Rejects every UPDATE and DELETE so the administrator decision log cannot be rewritten, including by service_role.';
