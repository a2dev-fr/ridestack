-- Hardening of the anonymous API and of what is kept, for 1.0 (SECURITY.md; audit of 2026-10-28).
--
-- - The network a request comes from (rate limits) is read from Cloudflare's CF-Connecting-IP when
--   the platform passes it on, else from the first X-Forwarded-For entry as before. An IPv6
--   address counts by its /64 (one subscriber's), anything that isn't an address shares one bucket.
--   Its daily hash is now an HMAC keyed with a secret kept in the Vault, so it can no longer be
--   turned back into an IP by trying them all.
-- - Ceilings over all networks together (private.limits): new installations and feedback a day.
-- - Installations unseen for 24 months are deleted; their feedback stays, unlinked.
-- - Feedback refuses more kinds of secrets (the app checks the same before sending:
--   src/renderer/components/FeedbackDialog.tsx).
-- - Every change to releases and admins is logged (private.audit_log, kept 24 months).
-- - Tables, sequences and functions created in public from now on give anon and authenticated
--   nothing by default: each migration grants what it means to (tests/database/invariants).

create extension if not exists supabase_vault;

-- ---------------------------------------------------------------- the network of a request

-- The HMAC key of private.client_ip_hash, created once, in the Vault (never in the repository).
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'busrider_network_key') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'busrider_network_key',
      'Key of private.client_ip_hash: daily rate-limit buckets that cannot be turned back into IPs.'
    );
  end if;
end $$;

-- The network a request comes from, as rate limits count it: CF-Connecting-IP when the platform
-- passes it on (Cloudflare sets it, a client can't), else the first X-Forwarded-For entry; an IPv6
-- address by its /64; 'unknown' for anything that isn't an address; 'local' outside a request.
create function private.client_network() returns text
language plpgsql stable set search_path = '' as $$
declare
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
  v_raw text;
  v_ip inet;
begin
  v_raw := btrim(coalesce(
    nullif(btrim(v_headers ->> 'cf-connecting-ip'), ''),
    split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)
  ));
  if v_raw = '' then
    return 'local';
  end if;
  begin
    v_ip := v_raw::inet;
  exception when others then
    return 'unknown';
  end;
  if family(v_ip) = 6 then
    return host(network(set_masklen(v_ip, 64))) || '/64';
  end if;
  return host(v_ip);
end $$;

-- Keyed hash of the request's network for the day (new installations, the app's sign-ins).
create or replace function private.client_ip_hash() returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'busrider_network_key');
begin
  if v_key is null then
    raise exception 'The Vault secret busrider_network_key is missing (migration 20261028200000).';
  end if;
  return encode(extensions.hmac(private.client_network() || ':' || current_date::text, v_key, 'sha256'), 'hex');
end $$;

-- ---------------------------------------------------------------- ceilings over all networks

create table private.limits (
  name text primary key,
  value integer not null check (value > 0),
  note text not null default ''
);
comment on table private.limits is
  'Daily ceilings over all networks together. Change one with SQL (update private.limits set value = … where name = …): no migration needed.';
insert into private.limits (name, value, note) values
  ('installs_per_day', 25000, 'New installations a day (Feedback & roadmap registers one on first use).'),
  ('feedback_per_day', 5000, 'Feedback a day, all installations together.');

create function private.limit_of(p_name text) returns integer
language sql stable set search_path = '' as $$
  select value from private.limits where name = p_name;
$$;

-- As in 20261026190000, with the keyed network hash and the day's ceiling for new installations.
create or replace function private.check_install(p_install_id uuid, p_secret text, p_app_version text, p_channel text)
returns public.installs
language plpgsql security definer set search_path = '' as $$
declare
  v_install public.installs;
  v_hash text;
  v_count integer;
begin
  if p_install_id is null or p_secret is null or p_secret !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception using errcode = 'PT400', message = 'Invalid installation.';
  end if;
  if p_channel is not null and p_channel not in ('store', 'installer', 'dev') then
    raise exception using errcode = 'PT400', message = 'Invalid channel.';
  end if;
  v_hash := encode(extensions.digest(p_secret, 'sha256'), 'hex');

  select * into v_install from public.installs where id = p_install_id for update;
  if not found then
    -- New installation: at most 20 per network and per day, and the day's ceiling in all.
    insert into private.registrations (ip_hash, day, count)
      values (private.client_ip_hash(), current_date, 1)
      on conflict (ip_hash, day) do update set count = private.registrations.count + 1
      returning count into v_count;
    if v_count > 20 then
      raise exception using errcode = 'PT429', message = 'Too many new installations from this network today.';
    end if;
    if (select sum(count) from private.registrations where day = current_date) > private.limit_of('installs_per_day') then
      raise exception using errcode = 'PT429', message = 'Too many new installations today. Try again tomorrow.';
    end if;
    insert into public.installs (id, secret_hash, app_version, channel)
      values (p_install_id, v_hash, left(p_app_version, 32), p_channel)
      returning * into v_install;
    return v_install;
  end if;

  if v_install.secret_hash <> v_hash then
    raise exception using errcode = 'PT403', message = 'Unknown installation.';
  end if;
  if v_install.blocked then
    raise exception using errcode = 'PT403', message = 'This installation is blocked.';
  end if;
  update public.installs
     set last_seen_at = now(),
         app_version = coalesce(left(p_app_version, 32), app_version),
         channel = coalesce(p_channel, channel)
   where id = p_install_id
   returning * into v_install;
  return v_install;
end $$;

-- ---------------------------------------------------------------- feedback

-- Secrets a feedback must not carry: Service Bus and Azure keys, SAS signatures, an address with
-- its password, JSON Web Tokens, Supabase secret keys, private keys, a connection string's password.
-- The app's FeedbackDialog.tsx (SECRET_PATTERN) checks the same before sending.
create function private.has_secret(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_text, '') ~* (
    'SharedAccessKey[[:space:]]*=|SharedAccessSignature|Endpoint[[:space:]]*=[[:space:]]*sb://'
    || '|AccountKey[[:space:]]*=|[?&;]sig=[A-Za-z0-9%+/=]{16}'
    || '|[a-z][a-z0-9+.-]*://[^[:space:]/:@]+:(?![0-9]+/@)[^[:space:]@]+@'
    || '|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}'
    || '|sb_secret_|-----BEGIN [A-Z ]*PRIVATE KEY-----'
    || '|(^|[;[:space:]])(password|pwd)[[:space:]]*=[^;[:space:]]'
  );
$$;

-- As in 20261026190000, with private.has_secret and the day's ceiling over all installations.
create or replace function public.app_send_feedback(
  p_install_id uuid,
  p_secret text,
  p_kind text,
  p_summary text,
  p_details text default '',
  p_email text default null,
  p_app_version text default null,
  p_os text default null,
  p_channel text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_install public.installs;
  v_summary text := btrim(coalesce(p_summary, ''));
  v_details text := btrim(coalesce(p_details, ''));
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_today date := (now() at time zone 'utc')::date;
  v_id uuid;
begin
  v_install := private.check_install(p_install_id, p_secret, null, null);
  if p_kind is null or p_kind not in ('bug', 'idea', 'other') then
    raise exception using errcode = 'PT400', message = 'Choose a type: bug, idea or other.';
  end if;
  if char_length(v_summary) = 0 then
    raise exception using errcode = 'PT400', message = 'Write a one-line summary.';
  end if;
  if char_length(v_summary) > 120 or char_length(v_details) > 4000 then
    raise exception using errcode = 'PT400', message = 'The summary or the details are too long.';
  end if;
  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception using errcode = 'PT400', message = 'Enter a valid email or leave it empty.';
  end if;
  if private.has_secret(v_summary) or private.has_secret(v_details) or private.has_secret(v_email) then
    raise exception using errcode = 'PT400', message = 'Remove the connection string or key before sending.';
  end if;
  if v_install.last_feedback_at is not null and v_install.last_feedback_at > now() - interval '30 seconds' then
    raise exception using errcode = 'PT429', message = 'Wait a moment before sending another feedback.';
  end if;
  if v_install.feedback_day = v_today and v_install.feedback_day_count >= 10 then
    raise exception using errcode = 'PT429', message = 'This installation has sent its 10 feedbacks for today.';
  end if;
  if (select count(*) from public.feedback where created_at >= v_today::timestamp at time zone 'utc')
     >= private.limit_of('feedback_per_day') then
    raise exception using errcode = 'PT429', message = 'Busrider has received too much feedback today. Try again tomorrow.';
  end if;

  insert into public.feedback (install_id, kind, summary, details, email, app_version, os, channel)
    values (
      v_install.id, p_kind, v_summary, v_details, v_email, left(p_app_version, 32), left(p_os, 64),
      case when p_channel in ('store', 'installer', 'dev') then p_channel end
    )
    returning id into v_id;
  update public.installs
     set feedback_count = feedback_count + 1,
         last_feedback_at = now(),
         feedback_day = v_today,
         feedback_day_count = case when feedback_day = v_today then feedback_day_count + 1 else 1 end
   where id = v_install.id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- who changed releases and admins

create table private.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- The signed-in user (auth.uid()), and the assurance level of their session; null from SQL.
  actor uuid,
  aal text,
  table_name text not null,
  operation text not null check (operation in ('INSERT', 'UPDATE', 'DELETE')),
  old_row jsonb,
  new_row jsonb
);
create index audit_log_at_idx on private.audit_log (at desc);
comment on table private.audit_log is
  'Changes to public.app_releases and public.admins: who (auth.uid(), null from SQL), when, before and after. Kept 24 months.';

create function private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.audit_log (actor, aal, table_name, operation, old_row, new_row)
    values (
      auth.uid(),
      auth.jwt() ->> 'aal',
      tg_table_name,
      tg_op,
      case when tg_op <> 'INSERT' then to_jsonb(old) end,
      case when tg_op <> 'DELETE' then to_jsonb(new) end
    );
  return null;
end $$;

create trigger app_releases_audit after insert or update or delete on public.app_releases
  for each row execute function private.audit_change();
create trigger admins_audit after insert or update or delete on public.admins
  for each row execute function private.audit_change();

-- ---------------------------------------------------------------- retention (privacy policy)

-- As in 20261026190000, plus installations unseen for 24 months and the audit log.
create or replace function private.apply_retention() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.feedback where created_at < now() - interval '24 months';
  delete from public.votes v using public.polls p where v.poll_id = p.id and p.status = 'closed';
  update public.polls set votes_purged = true where status = 'closed' and not votes_purged;
  delete from private.registrations where day < current_date - 2;
  -- An installation unseen for 24 months: its feedback stays (unlinked), its votes in open polls
  -- go (their counts stay), and it registers again if it ever comes back.
  delete from public.installs where last_seen_at < now() - interval '24 months';
  delete from private.audit_log where at < now() - interval '24 months';
end $$;

-- ---------------------------------------------------------------- privileges

-- Nothing in private is callable from the API, but private.is_admin by signed-in users.
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_admin() to authenticated;

-- An admin page's function, which Supabase's default privileges had left to anon too.
revoke execute on function public.admin_versions_seen(text) from anon;

-- From now on, what a migration creates in public gives anon and authenticated nothing until it
-- grants it (Supabase grants them everything by default, leaving it all to row level security).
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
