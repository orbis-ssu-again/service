create schema if not exists orbis_private;
revoke all on schema orbis_private from public, anon, authenticated, service_role;

create table if not exists orbis_private.pilot_state (
    id boolean primary key default true check (id),
    generation bigint not null check (generation > 0),
    state jsonb not null check (jsonb_typeof(state) = 'object')
);
alter table orbis_private.pilot_state enable row level security;
revoke all on table orbis_private.pilot_state from public, anon, authenticated, service_role;

create or replace function public.orbis_read_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(
        (select jsonb_build_object('generation', generation::text, 'state', state)
         from orbis_private.pilot_state where id),
        jsonb_build_object('generation', '0', 'state', null)
    );
$$;

create or replace function public.orbis_commit_state(expected_generation text, snapshot jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
    if expected_generation = '0' then
        insert into orbis_private.pilot_state (id, generation, state)
        values (true, 1, snapshot)
        on conflict (id) do nothing;
    else
        update orbis_private.pilot_state
        set generation = generation + 1, state = snapshot
        where id and generation::text = expected_generation;
    end if;
    return found;
end;
$$;

revoke all on function public.orbis_read_state() from public, anon, authenticated;
revoke all on function public.orbis_commit_state(text, jsonb) from public, anon, authenticated;
grant execute on function public.orbis_read_state() to service_role;
grant execute on function public.orbis_commit_state(text, jsonb) to service_role;
notify pgrst, 'reload schema';
