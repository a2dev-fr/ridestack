-- Busrider accounts and the Pro plan.
--
-- An account is optional and has no password: people sign in on the website (busrider.app)
-- with Supabase Auth (an email code, GitHub or Microsoft). The desktop app never signs in
-- itself; it signs in through the browser with a device code:
--
--   1. the app asks for a code (app_device_start) and opens busrider.app/activate, which shows
--      the same code;
--   2. the user, signed in on the website, approves it (account_device_request, then
--      account_device_approve; or account_device_deny);
--   3. the app's poll (app_device_poll) then gets a device token, once.
--
-- With its token, the app reads its licence (app_device_licence: account, plan, until when),
-- signed by the licence Edge Function (supabase/functions/licence), and works offline with it
-- for 14 days. Only SHA-256 hashes of device codes and tokens are stored. An account has at
-- most 3 devices; signing out (in the app, or from the website's /account) deletes the device.
--
-- Pro comes from a subscription: the launch offer's free months (source 'trial', once per
-- account), a payment (source 'paddle', later) or a grant by an admin (source 'manual').
--
-- Tables have row level security on and nothing for anonymous clients. Signed-in users go
-- through the account_* functions, and only for their own account; admins read everything
-- and manage subscriptions from /admin.

-- ---------------------------------------------------------------- tables

create table public.accounts (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (char_length(email) <= 254),
  display_name text check (char_length(display_name) <= 80),
  created_at timestamptz not null default now()
);
comment on table public.accounts is 'Busrider accounts, one per Supabase Auth user, created the first time they use an account function.';

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  plan text not null default 'pro' check (plan in ('pro')),
  source text not null check (source in ('trial', 'paddle', 'manual')),
  status text not null default 'active' check (status in ('active', 'past_due', 'canceled')),
  starts_at timestamptz not null default now(),
  -- Pro until then; null: no end (a manual grant).
  ends_at timestamptz,
  -- Paddle's ids, set by its webhook.
  provider_customer_id text,
  provider_subscription_id text unique,
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscriptions_period check (ends_at is null or ends_at > starts_at),
  constraint subscriptions_trial_ends check (source <> 'trial' or ends_at is not null)
);
create index subscriptions_account_id_idx on public.subscriptions (account_id);
-- The launch offer's free months: once per account.
create unique index subscriptions_one_trial_idx on public.subscriptions (account_id) where source = 'trial';
comment on table public.subscriptions is 'Pro for an account: active (or past due) from starts_at until ends_at (null: no end).';

create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function private.touch_updated_at();

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  token_hash text not null unique,
  name text not null check (char_length(name) between 1 and 64),
  platform text not null check (platform in ('windows', 'macos', 'linux')),
  app_version text check (char_length(app_version) <= 32),
  channel text check (channel in ('store', 'installer', 'dev')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index devices_account_id_idx on public.devices (account_id);
comment on table public.devices is 'Signed-in copies of the app. token_hash is the hex SHA-256 of the token the app keeps encrypted.';

create table private.device_codes (
  code_hash text primary key,
  -- 8 characters out of 30, shown as XXXX-XXXX.
  user_code text not null unique check (user_code ~ '^[2-9A-HJKMNP-TV-Z]{8}$'),
  name text not null,
  platform text not null,
  app_version text,
  channel text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  account_id uuid references public.accounts (id) on delete cascade,
  approved_at timestamptz,
  denied_at timestamptz
);
comment on table private.device_codes is 'Sign-ins waiting for approval on the website. code_hash: SHA-256 of the device code the app polls with.';

create table private.device_starts (
  ip_hash text not null,
  day date not null,
  count integer not null default 0,
  primary key (ip_hash, day)
);
comment on table private.device_starts is 'Sign-ins started per day and per network (salted hash of the client IP).';

create table private.code_misses (
  account_id uuid not null references public.accounts (id) on delete cascade,
  hour timestamptz not null,
  count integer not null default 0,
  primary key (account_id, hour)
);
comment on table private.code_misses is 'Unknown codes entered per account and per hour.';

-- ---------------------------------------------------------------- helpers (private, not exposed)

create function private.sha256(p_value text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(p_value, 'sha256'), 'hex');
$$;

-- 32 random bytes, base64url without padding (43 characters).
create function private.random_token() returns text
language sql volatile set search_path = '' as $$
  select rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
$$;

-- 8 characters out of 30 (no 0, 1, I, L, O or U); bytes of 240 and more are skipped so that
-- every character is equally likely.
create function private.random_user_code() returns text
language plpgsql volatile set search_path = '' as $$
declare
  v_alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_bytes bytea := extensions.gen_random_bytes(16);
  v_code text := '';
  v_byte integer;
  i integer := 0;
begin
  while char_length(v_code) < 8 loop
    if i >= 16 then
      v_bytes := extensions.gen_random_bytes(16);
      i := 0;
    end if;
    v_byte := get_byte(v_bytes, i);
    i := i + 1;
    if v_byte < 240 then
      v_code := v_code || substr(v_alphabet, v_byte % 30 + 1, 1);
    end if;
  end loop;
  return v_code;
end $$;

-- "k7m2-qx4p", "K7M2 QX4P" → "K7M2QX4P".
create function private.normalize_user_code(p_code text) returns text
language sql immutable set search_path = '' as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
$$;

-- Salted hash of the client's IP for the day (as for new installations).
create function private.client_ip_hash() returns text
language sql stable set search_path = '' as $$
  select private.sha256(
    btrim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', 'local'), ',', 1))
      || ':' || current_date::text
  );
$$;

-- The launch offer: Pro free for 3 months, no card, for accounts that start it before April 2027.
create function private.trial_offer() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('days', 90, 'endsAt', timestamptz '2027-04-01 00:00 Europe/Paris');
$$;

create function private.device_limit() returns integer
language sql immutable set search_path = '' as $$
  select 3;
$$;

-- The caller's account, created on first use from their Supabase Auth user.
create function private.ensure_account() returns public.accounts
language plpgsql security definer set search_path = '' as $$
declare
  v_user auth.users;
  v_account public.accounts;
begin
  select * into v_user from auth.users where id = auth.uid();
  if not found then
    raise exception using errcode = 'PT401', message = 'Sign in first.';
  end if;
  insert into public.accounts (id, email, display_name)
    values (
      v_user.id,
      left(coalesce(v_user.email, ''), 254),
      nullif(left(btrim(coalesce(
        v_user.raw_user_meta_data ->> 'full_name',
        v_user.raw_user_meta_data ->> 'name',
        v_user.raw_user_meta_data ->> 'user_name',
        ''
      )), 80), '')
    )
    on conflict (id) do update
      set email = excluded.email,
          display_name = coalesce(excluded.display_name, public.accounts.display_name)
    returning * into v_account;
  return v_account;
end $$;

-- The device a token belongs to; 401 when it is signed out (or never was signed in).
create function private.device_of(p_token text) returns public.devices
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices;
begin
  if p_token is not null and p_token ~ '^[A-Za-z0-9_-]{43}$' then
    select * into v_device from public.devices where token_hash = private.sha256(p_token);
    if found then
      return v_device;
    end if;
  end if;
  raise exception using errcode = 'PT401', message = 'This device is signed out.';
end $$;

-- An account's plan, as the app and the website show it:
-- { plan: 'pro' | 'free',
--   subscription: { source, status, startsAt, endsAt, active } | null  (the active one, else the last one that ended),
--   trial: { available, days, offerEndsAt } }
create function private.plan_json(p_account_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_sub public.subscriptions;
  v_active boolean;
  v_offer jsonb := private.trial_offer();
begin
  select * into v_sub
    from public.subscriptions s
   where s.account_id = p_account_id and s.starts_at <= now()
   order by (s.status in ('active', 'past_due') and (s.ends_at is null or s.ends_at > now())) desc,
            s.ends_at desc nulls first
   limit 1;
  v_active := v_sub.id is not null
    and v_sub.status in ('active', 'past_due')
    and (v_sub.ends_at is null or v_sub.ends_at > now());
  return jsonb_build_object(
    'plan', case when v_active then 'pro' else 'free' end,
    'subscription', case when v_sub.id is not null then jsonb_build_object(
      'source', v_sub.source,
      'status', v_sub.status,
      'startsAt', v_sub.starts_at,
      'endsAt', v_sub.ends_at,
      'active', v_active
    ) end,
    'trial', jsonb_build_object(
      'available', not v_active
        and now() < (v_offer ->> 'endsAt')::timestamptz
        and not exists (select 1 from public.subscriptions where account_id = p_account_id and source = 'trial'),
      'days', (v_offer ->> 'days')::int,
      'offerEndsAt', v_offer -> 'endsAt'
    )
  );
end $$;

-- What a device may do, for 14 days without asking again. The licence Edge Function signs
-- this exact text; the app checks the signature, its device id and the dates.
create function private.licence(p_device public.devices) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'v', 1,
    'deviceId', p_device.id,
    'account', jsonb_build_object('id', a.id, 'email', a.email, 'name', a.display_name),
    'issuedAt', now(),
    'validUntil', now() + interval '14 days'
  ) || private.plan_json(a.id)
  from public.accounts a
  where a.id = p_device.account_id;
$$;

-- Starts the launch offer's free months.
create function private.start_trial(p_account_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_plan jsonb := private.plan_json(p_account_id);
begin
  if v_plan ->> 'plan' = 'pro' then
    raise exception using errcode = 'PT409', message = 'This account already has Pro.';
  end if;
  if exists (select 1 from public.subscriptions where account_id = p_account_id and source = 'trial') then
    raise exception using errcode = 'PT409', message = 'This account has already used its free months.';
  end if;
  if not (v_plan -> 'trial' ->> 'available')::boolean then
    raise exception using errcode = 'PT409', message = 'The launch offer has ended.';
  end if;
  insert into public.subscriptions (account_id, source, starts_at, ends_at)
    values (p_account_id, 'trial', now(), now() + make_interval(days => (v_plan -> 'trial' ->> 'days')::int));
end $$;

-- A code entered on the website: the pending (or already answered) sign-in it names, or null.
-- Unknown codes count against the account: 10 an hour.
create function private.find_user_code(p_account_id uuid, p_user_code text) returns private.device_codes
language plpgsql security definer set search_path = '' as $$
declare
  v_code private.device_codes;
  v_misses integer;
begin
  select coalesce(sum(count), 0) into v_misses
    from private.code_misses
   where account_id = p_account_id and hour = date_trunc('hour', now());
  if v_misses >= 10 then
    raise exception using errcode = 'PT429', message = 'Too many wrong codes. Wait an hour, then start again from Busrider.';
  end if;
  select * into v_code
    from private.device_codes
   where user_code = private.normalize_user_code(p_user_code)
     and expires_at > now()
     and (account_id is null or account_id = p_account_id)
   for update;
  if not found then
    insert into private.code_misses (account_id, hour, count) values (p_account_id, date_trunc('hour', now()), 1)
      on conflict (account_id, hour) do update set count = private.code_misses.count + 1;
    return null;
  end if;
  return v_code;
end $$;

create function private.code_json(p_code private.device_codes, p_account_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p_code.code_hash is null then jsonb_build_object('status', 'unknown') else jsonb_build_object(
    'status', case
      when p_code.denied_at is not null then 'denied'
      when p_code.approved_at is not null then 'approved'
      else 'pending' end,
    'name', p_code.name,
    'platform', p_code.platform,
    'appVersion', p_code.app_version,
    'createdAt', p_code.created_at,
    'expiresAt', p_code.expires_at,
    'devices', (select count(*) from public.devices where account_id = p_account_id),
    'deviceLimit', private.device_limit()
  ) end;
$$;

-- ---------------------------------------------------------------- API for the desktop app (anonymous)

-- Starts a sign-in. Returns { deviceCode, userCode, expiresAt, interval }: the app keeps the
-- device code to itself, shows the user code, and polls every `interval` seconds.
create function public.app_device_start(
  p_name text,
  p_platform text,
  p_app_version text default null,
  p_channel text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 64);
  v_count integer;
  v_device_code text := private.random_token();
  v_user_code text;
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if p_platform is null or p_platform not in ('windows', 'macos', 'linux') then
    raise exception using errcode = 'PT400', message = 'Invalid platform.';
  end if;
  if p_channel is not null and p_channel not in ('store', 'installer', 'dev') then
    raise exception using errcode = 'PT400', message = 'Invalid channel.';
  end if;
  insert into private.device_starts (ip_hash, day, count) values (private.client_ip_hash(), current_date, 1)
    on conflict (ip_hash, day) do update set count = private.device_starts.count + 1
    returning count into v_count;
  if v_count > 30 then
    raise exception using errcode = 'PT429', message = 'Too many sign-ins from this network today. Try again tomorrow.';
  end if;
  loop
    v_user_code := private.random_user_code();
    exit when not exists (select 1 from private.device_codes where user_code = v_user_code);
  end loop;
  insert into private.device_codes (code_hash, user_code, name, platform, app_version, channel, expires_at)
    values (
      private.sha256(v_device_code), v_user_code, coalesce(nullif(v_name, ''), 'Busrider'), p_platform,
      left(p_app_version, 32), p_channel, v_expires
    );
  return jsonb_build_object(
    'deviceCode', v_device_code,
    'userCode', v_user_code,
    'expiresAt', v_expires,
    'interval', 5
  );
end $$;

-- { status: 'pending' | 'denied' | 'expired' } or { status: 'approved', deviceId, deviceToken }:
-- the token is given once, and the code is gone after that.
create function public.app_device_poll(p_device_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code private.device_codes;
  v_token text;
  v_device_id uuid;
begin
  select * into v_code
    from private.device_codes
   where code_hash = private.sha256(coalesce(p_device_code, ''))
   for update;
  -- An approved code can still be collected for 10 minutes after it expires.
  if not found
     or (v_code.approved_at is null and v_code.expires_at <= now())
     or v_code.expires_at <= now() - interval '10 minutes' then
    return jsonb_build_object('status', 'expired');
  end if;
  if v_code.denied_at is not null then
    delete from private.device_codes where code_hash = v_code.code_hash;
    return jsonb_build_object('status', 'denied');
  end if;
  if v_code.approved_at is null then
    return jsonb_build_object('status', 'pending');
  end if;
  v_token := private.random_token();
  insert into public.devices (account_id, token_hash, name, platform, app_version, channel)
    values (v_code.account_id, private.sha256(v_token), v_code.name, v_code.platform, v_code.app_version, v_code.channel)
    returning id into v_device_id;
  delete from private.device_codes where code_hash = v_code.code_hash;
  return jsonb_build_object('status', 'approved', 'deviceId', v_device_id, 'deviceToken', v_token);
end $$;

-- The device's licence (private.licence), unsigned: the app asks the licence Edge Function,
-- which calls this and signs the answer. 401 when the device is signed out.
create function public.app_device_licence(
  p_device_token text,
  p_app_version text default null,
  p_channel text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices := private.device_of(p_device_token);
begin
  if p_channel is not null and p_channel not in ('store', 'installer', 'dev') then
    raise exception using errcode = 'PT400', message = 'Invalid channel.';
  end if;
  update public.devices
     set last_seen_at = now(),
         app_version = coalesce(left(p_app_version, 32), app_version),
         channel = coalesce(p_channel, channel)
   where id = v_device.id
   returning * into v_device;
  return private.licence(v_device);
end $$;

-- Starts the free months from the app; returns the new licence, unsigned (through the Edge Function too).
create function public.app_start_trial(p_device_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_device public.devices := private.device_of(p_device_token);
begin
  perform private.start_trial(v_device.account_id);
  return private.licence(v_device);
end $$;

-- Signs the device out (deletes it). Nothing happens for an unknown token.
create function public.app_device_sign_out(p_device_token text) returns void
language sql security definer set search_path = '' as $$
  delete from public.devices where token_hash = private.sha256(coalesce(p_device_token, ''));
$$;

-- ---------------------------------------------------------------- API for the website (signed in)

-- The sign-in a code names, for busrider.app/activate:
-- { status: 'pending' | 'approved' | 'denied', name, platform, appVersion, createdAt, expiresAt,
--   devices, deviceLimit } or { status: 'unknown' } (wrong or expired code).
create function public.account_device_request(p_user_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts := private.ensure_account();
begin
  return private.code_json(private.find_user_code(v_account.id, p_user_code), v_account.id);
end $$;

-- Approves a sign-in: the app's next poll gets its token. Same answer as account_device_request;
-- 409 when the account already has its 3 devices.
create function public.account_device_approve(p_user_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts := private.ensure_account();
  v_code private.device_codes := private.find_user_code(v_account.id, p_user_code);
begin
  if v_code.code_hash is not null and v_code.approved_at is null and v_code.denied_at is null then
    if (select count(*) from public.devices where account_id = v_account.id)
       + (select count(*) from private.device_codes where account_id = v_account.id and approved_at is not null)
       >= private.device_limit() then
      raise exception using errcode = 'PT409',
        message = 'Busrider is already signed in on 3 devices with this account. Sign one out from your account, then try again.';
    end if;
    update private.device_codes
       set account_id = v_account.id, approved_at = now()
     where code_hash = v_code.code_hash
     returning * into v_code;
  end if;
  return private.code_json(v_code, v_account.id);
end $$;

-- "It wasn't me": the app's next poll is told so. Same answer as account_device_request.
create function public.account_device_deny(p_user_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts := private.ensure_account();
  v_code private.device_codes := private.find_user_code(v_account.id, p_user_code);
begin
  if v_code.code_hash is not null and v_code.approved_at is null and v_code.denied_at is null then
    update private.device_codes
       set account_id = v_account.id, denied_at = now()
     where code_hash = v_code.code_hash
     returning * into v_code;
  end if;
  return private.code_json(v_code, v_account.id);
end $$;

-- The caller's account, for busrider.app/account:
-- { account: { id, email, name, createdAt }, plan, subscription, trial (as in the licence),
--   devices: [{ id, name, platform, appVersion, channel, createdAt, lastSeenAt }], deviceLimit }
create function public.account_get() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts := private.ensure_account();
begin
  return jsonb_build_object(
    'account', jsonb_build_object(
      'id', v_account.id, 'email', v_account.email, 'name', v_account.display_name, 'createdAt', v_account.created_at
    ),
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'platform', d.platform, 'appVersion', d.app_version,
        'channel', d.channel, 'createdAt', d.created_at, 'lastSeenAt', d.last_seen_at
      ) order by d.last_seen_at desc)
      from public.devices d where d.account_id = v_account.id
    ), '[]'::jsonb),
    'deviceLimit', private.device_limit()
  ) || private.plan_json(v_account.id);
end $$;

-- Signs one of the caller's devices out. Returns account_get().
create function public.account_remove_device(p_device_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts := private.ensure_account();
begin
  delete from public.devices where id = p_device_id and account_id = v_account.id;
  return public.account_get();
end $$;

-- Starts the free months from the website. Returns account_get().
create function public.account_start_trial() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_account public.accounts := private.ensure_account();
begin
  perform private.start_trial(v_account.id);
  return public.account_get();
end $$;

-- ---------------------------------------------------------------- privileges and row level security

-- New functions are executable by everyone by default (and by anon and authenticated through
-- Supabase's default privileges): take that back, then grant each API to its callers.
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_admin() to authenticated;

revoke execute on function public.app_device_start(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.app_device_poll(text) from public, anon, authenticated;
revoke execute on function public.app_device_licence(text, text, text) from public, anon, authenticated;
revoke execute on function public.app_start_trial(text) from public, anon, authenticated;
revoke execute on function public.app_device_sign_out(text) from public, anon, authenticated;
revoke execute on function public.account_device_request(text) from public, anon, authenticated;
revoke execute on function public.account_device_approve(text) from public, anon, authenticated;
revoke execute on function public.account_device_deny(text) from public, anon, authenticated;
revoke execute on function public.account_get() from public, anon, authenticated;
revoke execute on function public.account_remove_device(uuid) from public, anon, authenticated;
revoke execute on function public.account_start_trial() from public, anon, authenticated;

grant execute on function public.app_device_start(text, text, text, text) to anon, authenticated;
grant execute on function public.app_device_poll(text) to anon, authenticated;
grant execute on function public.app_device_licence(text, text, text) to anon, authenticated;
grant execute on function public.app_start_trial(text) to anon, authenticated;
grant execute on function public.app_device_sign_out(text) to anon, authenticated;
grant execute on function public.account_device_request(text) to authenticated;
grant execute on function public.account_device_approve(text) to authenticated;
grant execute on function public.account_device_deny(text) to authenticated;
grant execute on function public.account_get() to authenticated;
grant execute on function public.account_remove_device(uuid) to authenticated;
grant execute on function public.account_start_trial() to authenticated;

alter table public.accounts enable row level security;
alter table public.subscriptions enable row level security;
alter table public.devices enable row level security;

-- Anonymous clients get nothing from the tables.
revoke all on public.accounts, public.subscriptions, public.devices from anon;

-- Admins: read accounts and devices; grant, change or end subscriptions. Users go through account_*.
revoke insert, update, delete on public.accounts, public.devices from authenticated;
create policy "admins read accounts" on public.accounts for select to authenticated using (private.is_admin());
create policy "admins read devices" on public.devices for select to authenticated using (private.is_admin());
create policy "admins manage subscriptions" on public.subscriptions for all to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- ---------------------------------------------------------------- retention (privacy policy)

create function private.apply_account_retention() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.device_codes where expires_at < now() - interval '1 day';
  delete from private.device_starts where day < current_date - 2;
  delete from private.code_misses where hour < now() - interval '1 day';
  -- A device unseen for 12 months is signed out.
  delete from public.devices where last_seen_at < now() - interval '12 months';
end $$;
revoke execute on function private.apply_account_retention() from public, anon, authenticated;

select cron.schedule('busrider-account-retention', '15 3 * * *', 'select private.apply_account_retention()');
