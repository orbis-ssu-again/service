create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

create or replace function orbis_private.run_scheduled_batch()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
    origin text;
    worker_key text;
begin
    select decrypted_secret into origin
    from vault.decrypted_secrets where name = 'orbis_pilot_origin';
    select decrypted_secret into worker_key
    from vault.decrypted_secrets where name = 'orbis_scheduler_secret';

    if origin is null or worker_key is null then
        return null;
    end if;

    if origin !~ '^https://[A-Za-z0-9.-]+/?$' or worker_key !~ '^[a-f0-9]{64}$' then
        raise exception 'Verify the ORBIS origin and scheduler secret in Vault';
    end if;

    return net.http_post(
        url := rtrim(origin, '/') || '/api/batch-tick',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || worker_key),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
    );
end;
$$;

revoke all on function orbis_private.run_scheduled_batch() from public, anon, authenticated, service_role;

select cron.schedule('orbis-pilot-tick', '*/5 * * * *', 'select orbis_private.run_scheduled_batch()');
