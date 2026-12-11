-- Busrider: feature votes and feedback from the desktop app, managed from the website's admin.
--
-- The app never touches the tables. It calls three functions with the public key:
--   app_get_state, app_vote, app_send_feedback
-- Each one checks the installation id and secret (only a SHA-256 of the secret is stored),
-- registers a new installation on first use (rate-limited per network), and enforces the rules:
-- one vote per installation and per poll, feedback limits, no connection strings or keys.
-- Tables have row level security on and no policy for anonymous clients; signed-in admins
-- (public.admins) manage them from /admin. public_poll() serves the results to the landing page.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------- tables

create table public.installs (
  id uuid primary key,
  secret_hash text not null,
  app_version text check (char_length(app_version) <= 32),
  channel text check (channel in ('store', 'installer', 'dev')),
  blocked boolean not null default false,
  feedback_count integer not null default 0,
  feedback_day date,
  feedback_day_count integer not null default 0,
  last_feedback_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
comment on table public.installs is 'App installations. secret_hash is the hex SHA-256 of the secret the app keeps encrypted.';

create table private.registrations (
  ip_hash text not null,
  day date not null,
  count integer not null default 0,
  primary key (ip_hash, day)
);
comment on table private.registrations is 'New installations per day and per network (salted hash of the client IP).';

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  install_id uuid references public.installs (id) on delete set null,
  kind text not null check (kind in ('bug', 'idea', 'other')),
  summary text not null check (char_length(summary) between 1 and 120),
  details text not null default '' check (char_length(details) <= 4000),
  email text check (char_length(email) <= 254),
  app_version text check (char_length(app_version) <= 32),
  os text check (char_length(os) <= 64),
  channel text check (channel in ('store', 'installer', 'dev')),
  status text not null default 'new' check (status in ('new', 'triaged', 'planned', 'done', 'archived')),
  admin_note text not null default '' check (char_length(admin_note) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index feedback_created_at_idx on public.feedback (created_at desc);
create index feedback_install_id_idx on public.feedback (install_id);

create table public.polls (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  status text not null default 'draft' check (status in ('draft', 'open', 'closed')),
  -- [{ "id": "sessions", "title": "Sessions", "description": "…", "icon": "channel" }, …]
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 8),
  winner text,
  votes_purged boolean not null default false,
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  closed_at timestamptz
);

create table public.poll_counts (
  poll_id uuid not null references public.polls (id) on delete cascade,
  option text not null,
  count integer not null default 0 check (count >= 0),
  primary key (poll_id, option)
);
comment on table public.poll_counts is 'Vote totals, kept after the individual votes of a closed poll are deleted.';

create table public.votes (
  poll_id uuid not null references public.polls (id) on delete cascade,
  install_id uuid not null references public.installs (id) on delete cascade,
  option text not null,
  app_version text,
  channel text,
  created_at timestamptz not null default now(),
  primary key (poll_id, install_id)
);

create table public.site_config (
  id integer primary key default 1 check (id = 1),
  current_poll_id uuid references public.polls (id) on delete set null
);
insert into public.site_config (id) values (1);

create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now()
);
comment on table public.admins is 'Accounts allowed on /admin. Add one: insert into public.admins (user_id, email) select id, email from auth.users where email = ''…'';';

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger feedback_updated_at before update on public.feedback
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------- helpers (private, not exposed)

create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Checks (or registers) an installation. Errors use PostgREST's PTxxx codes, which become the HTTP status.
create function private.check_install(p_install_id uuid, p_secret text, p_app_version text, p_channel text)
returns public.installs
language plpgsql security definer set search_path = '' as $$
declare
  v_install public.installs;
  v_hash text;
  v_ip text;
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
    -- New installation: at most 20 per network and per day.
    v_ip := btrim(split_part(coalesce(current_setting('request.headers', true)::json ->> 'x-forwarded-for', 'local'), ',', 1));
    insert into private.registrations (ip_hash, day, count)
      values (encode(extensions.digest(v_ip || ':' || current_date::text, 'sha256'), 'hex'), current_date, 1)
      on conflict (ip_hash, day) do update set count = private.registrations.count + 1
      returning count into v_count;
    if v_count > 20 then
      raise exception using errcode = 'PT429', message = 'Too many new installations from this network today.';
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

-- A poll as the app and the landing page see it (null for a draft or a missing poll).
create function private.poll_json(p_poll_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id,
    'title', p.title,
    'status', p.status,
    'winner', p.winner,
    'options', p.options,
    'counts', coalesce((select jsonb_object_agg(c.option, c.count) from public.poll_counts c where c.poll_id = p.id), '{}'::jsonb),
    'total', coalesce((select sum(c.count)::integer from public.poll_counts c where c.poll_id = p.id), 0)
  )
  from public.polls p
  where p.id = p_poll_id and p.status <> 'draft';
$$;

-- ---------------------------------------------------------------- API for the desktop app

-- { poll: { id, title, status, winner, options, counts, total } | null, myVote: option id | null }
create function public.app_get_state(
  p_install_id uuid,
  p_secret text,
  p_app_version text default null,
  p_channel text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_install public.installs;
  v_poll_id uuid;
  v_vote text;
begin
  v_install := private.check_install(p_install_id, p_secret, p_app_version, p_channel);
  select current_poll_id into v_poll_id from public.site_config where id = 1;
  if v_poll_id is not null then
    select option into v_vote from public.votes where poll_id = v_poll_id and install_id = v_install.id;
  end if;
  return jsonb_build_object('poll', private.poll_json(v_poll_id), 'myVote', v_vote);
end $$;

-- One vote per installation and per poll, final. Returns the new state, like app_get_state.
create function public.app_vote(
  p_install_id uuid,
  p_secret text,
  p_poll_id uuid,
  p_option text,
  p_app_version text default null,
  p_channel text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_install public.installs;
  v_poll public.polls;
begin
  v_install := private.check_install(p_install_id, p_secret, p_app_version, p_channel);
  select * into v_poll from public.polls where id = p_poll_id for update;
  if not found or v_poll.status <> 'open' then
    raise exception using errcode = 'PT409', message = 'This vote is closed.';
  end if;
  if not exists (select 1 from jsonb_array_elements(v_poll.options) o where o ->> 'id' = p_option) then
    raise exception using errcode = 'PT400', message = 'Unknown option.';
  end if;
  begin
    insert into public.votes (poll_id, install_id, option, app_version, channel)
      values (p_poll_id, v_install.id, p_option, left(p_app_version, 32), v_install.channel);
  exception when unique_violation then
    raise exception using errcode = 'PT409', message = 'This installation has already voted.';
  end;
  insert into public.poll_counts (poll_id, option, count) values (p_poll_id, p_option, 1)
    on conflict (poll_id, option) do update set count = public.poll_counts.count + 1;
  return jsonb_build_object('poll', private.poll_json(p_poll_id), 'myVote', p_option);
end $$;

-- Returns the feedback id. app_version, os and channel are only sent when the user agrees.
create function public.app_send_feedback(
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
  if concat_ws(' ', v_summary, v_details, v_email) ~* '(SharedAccessKey[[:space:]]*=|SharedAccessSignature|Endpoint[[:space:]]*=[[:space:]]*sb://)' then
    raise exception using errcode = 'PT400', message = 'Remove the connection string or key before sending.';
  end if;
  if v_install.last_feedback_at is not null and v_install.last_feedback_at > now() - interval '30 seconds' then
    raise exception using errcode = 'PT429', message = 'Wait a moment before sending another feedback.';
  end if;
  if v_install.feedback_day = v_today and v_install.feedback_day_count >= 10 then
    raise exception using errcode = 'PT429', message = 'This installation has sent its 10 feedbacks for today.';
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

-- Current poll results for the landing page (null when there is none, or it is a draft).
create function public.public_poll() returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.poll_json((select current_poll_id from public.site_config where id = 1));
$$;

-- ---------------------------------------------------------------- privileges and row level security

revoke execute on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function private.is_admin() to authenticated;

revoke execute on function public.app_get_state(uuid, text, text, text) from public;
revoke execute on function public.app_vote(uuid, text, uuid, text, text, text) from public;
revoke execute on function public.app_send_feedback(uuid, text, text, text, text, text, text, text, text) from public;
revoke execute on function public.public_poll() from public;
grant execute on function public.app_get_state(uuid, text, text, text) to anon, authenticated;
grant execute on function public.app_vote(uuid, text, uuid, text, text, text) to anon, authenticated;
grant execute on function public.app_send_feedback(uuid, text, text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.public_poll() to anon, authenticated;

alter table public.installs enable row level security;
alter table public.feedback enable row level security;
alter table public.polls enable row level security;
alter table public.poll_counts enable row level security;
alter table public.votes enable row level security;
alter table public.site_config enable row level security;
alter table public.admins enable row level security;

-- Anonymous clients get nothing from the tables.
revoke all on public.installs, public.feedback, public.polls, public.poll_counts, public.votes,
  public.site_config, public.admins from anon;

-- Admins: read installations, block or unblock them (and nothing else).
revoke insert, update, delete on public.installs from authenticated;
grant update (blocked) on public.installs to authenticated;
create policy "admins read installs" on public.installs for select to authenticated using (private.is_admin());
create policy "admins block installs" on public.installs for update to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- Admins: read, triage (status, note) and delete feedback; never create or rewrite it.
revoke insert, update on public.feedback from authenticated;
grant update (status, admin_note) on public.feedback to authenticated;
create policy "admins read feedback" on public.feedback for select to authenticated using (private.is_admin());
create policy "admins triage feedback" on public.feedback for update to authenticated
  using (private.is_admin()) with check (private.is_admin());
create policy "admins delete feedback" on public.feedback for delete to authenticated using (private.is_admin());

-- Admins: polls in full; counts and votes read-only (written by app_vote).
create policy "admins manage polls" on public.polls for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
revoke insert, update, delete on public.poll_counts, public.votes from authenticated;
create policy "admins read counts" on public.poll_counts for select to authenticated using (private.is_admin());
create policy "admins read votes" on public.votes for select to authenticated using (private.is_admin());

revoke insert, delete on public.site_config from authenticated;
create policy "admins read site config" on public.site_config for select to authenticated using (private.is_admin());
create policy "admins update site config" on public.site_config for update to authenticated
  using (private.is_admin()) with check (private.is_admin());

-- Signed-in users can see whether they are an admin; admins are added with SQL only.
revoke insert, update, delete on public.admins from authenticated;
create policy "users see their admin row" on public.admins for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------- retention (privacy policy)

create function private.apply_retention() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.feedback where created_at < now() - interval '24 months';
  delete from public.votes v using public.polls p where v.poll_id = p.id and p.status = 'closed';
  update public.polls set votes_purged = true where status = 'closed' and not votes_purged;
  delete from private.registrations where day < current_date - 2;
end $$;

select cron.schedule('busrider-retention', '0 3 * * *', 'select private.apply_retention()');

-- ---------------------------------------------------------------- first poll

with first_poll as (
  insert into public.polls (title, status, opened_at, options)
  values (
    'Which feature should come next?',
    'open',
    now(),
    '[
      {"id": "entra-sign-in", "title": "Microsoft Entra ID sign-in", "description": "Connect with your Entra ID account and Azure roles, without storing any key.", "icon": "person"},
      {"id": "sessions", "title": "Sessions", "description": "Browse the sessions of a session-enabled entity and read or edit their state.", "icon": "channel"},
      {"id": "test-rules", "title": "Test a message against rules", "description": "Check which subscription rules a sample message would match.", "icon": "filter"}
    ]'::jsonb
  )
  returning id
)
update public.site_config set current_poll_id = (select id from first_poll) where id = 1;
