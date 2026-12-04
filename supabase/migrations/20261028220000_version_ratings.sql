-- Busrider: version ratings from the desktop app (Feedback & roadmap), read from the website's admin.
--
-- The app calls one function with the public key: app_rate. It checks the installation like the
-- other app_* functions (private.check_install) and keeps one rating per installation and per
-- release: "1.1" for 1.1.0, 1.1.1… (a patch keeps the rating of its release). From 1 to 5 stars,
-- changed at will (30 changes a day at most), with an optional note of one line. The first stars
-- are kept beside the current ones, to see whether a release disappoints with use; app_version
-- says which patch the last change came from.
--
-- The app keeps its own rating on the computer and shows it from there: only a rating sent calls
-- the service. rating_counts keeps the totals per release, stars and channel, so they survive the
-- ratings deleted by the retention job (24 months after their last change, like feedback, or with
-- their installation, unseen for 24 months). The note refuses what feedback refuses
-- (private.has_secret, 20261028200000). Tables have row level security on and give anonymous
-- clients nothing; admins (aal2, 20261028210000) read them.

-- ---------------------------------------------------------------- tables

create table public.ratings (
  install_id uuid not null references public.installs (id) on delete cascade,
  release text not null check (release ~ '^[0-9]{1,4}\.[0-9]{1,4}$'),
  stars smallint not null check (stars between 1 and 5),
  first_stars smallint not null check (first_stars between 1 and 5),
  note text not null default '' check (char_length(note) <= 280),
  app_version text check (char_length(app_version) <= 32),
  channel text not null check (channel in ('store', 'installer', 'dev')),
  changes integer not null default 0,
  change_day date,
  change_day_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (install_id, release)
);
create index ratings_release_idx on public.ratings (release, updated_at desc);
comment on table public.ratings is 'One rating per installation and per release (major.minor), written by app_rate. first_stars is the first rating given, stars the current one.';

create table public.rating_counts (
  release text not null,
  stars smallint not null check (stars between 1 and 5),
  channel text not null check (channel in ('store', 'installer', 'dev')),
  count integer not null default 0 check (count >= 0),
  primary key (release, stars, channel)
);
comment on table public.rating_counts is 'Current ratings per release, stars and channel, kept after the ratings themselves are deleted.';

-- ---------------------------------------------------------------- API for the desktop app

-- Rates the release of p_app_version. p_note null keeps the note, '' removes it.
-- Returns { release, stars, note, updatedAt }.
create function public.app_rate(
  p_install_id uuid,
  p_secret text,
  p_stars integer,
  p_note text default null,
  p_app_version text default null,
  p_channel text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_install public.installs;
  v_release text := substring(coalesce(p_app_version, '') from '^([0-9]{1,4}\.[0-9]{1,4})([.+-]|$)');
  v_note text := case when p_note is null then null else btrim(p_note) end;
  v_today date := (now() at time zone 'utc')::date;
  v_rating public.ratings;
begin
  -- Locks the installation's row: two ratings of one installation never run at once.
  v_install := private.check_install(p_install_id, p_secret, p_app_version, p_channel);
  if v_release is null then
    raise exception using errcode = 'PT400', message = 'Invalid version.';
  end if;
  if p_channel is null then
    raise exception using errcode = 'PT400', message = 'Invalid channel.';
  end if;
  if p_stars is null or p_stars not between 1 and 5 then
    raise exception using errcode = 'PT400', message = 'Choose from 1 to 5 stars.';
  end if;
  if v_note is not null and char_length(v_note) > 280 then
    raise exception using errcode = 'PT400', message = 'The note is too long.';
  end if;
  if v_note is not null and private.has_secret(v_note) then
    raise exception using errcode = 'PT400', message = 'Remove the connection string or key before sending.';
  end if;

  select * into v_rating from public.ratings where install_id = v_install.id and release = v_release;
  if not found then
    insert into public.ratings (install_id, release, stars, first_stars, note, app_version, channel, change_day, change_day_count)
      values (v_install.id, v_release, p_stars, p_stars, coalesce(v_note, ''), left(p_app_version, 32), p_channel, v_today, 1)
      returning * into v_rating;
    insert into public.rating_counts (release, stars, channel, count) values (v_release, p_stars, p_channel, 1)
      on conflict (release, stars, channel) do update set count = public.rating_counts.count + 1;
  else
    if v_rating.change_day = v_today and v_rating.change_day_count >= 30 then
      raise exception using errcode = 'PT429', message = 'This installation has changed its rating too often today. Try again tomorrow.';
    end if;
    if v_rating.stars <> p_stars or v_rating.channel <> p_channel then
      update public.rating_counts set count = count - 1
       where release = v_release and stars = v_rating.stars and channel = v_rating.channel and count > 0;
      insert into public.rating_counts (release, stars, channel, count) values (v_release, p_stars, p_channel, 1)
        on conflict (release, stars, channel) do update set count = public.rating_counts.count + 1;
    end if;
    update public.ratings
       set stars = p_stars,
           note = coalesce(v_note, note),
           app_version = left(p_app_version, 32),
           channel = p_channel,
           changes = changes + 1,
           change_day = v_today,
           change_day_count = case when change_day = v_today then change_day_count + 1 else 1 end,
           updated_at = now()
     where install_id = v_install.id and release = v_release
     returning * into v_rating;
  end if;
  return jsonb_build_object(
    'release', v_rating.release,
    'stars', v_rating.stars,
    'note', v_rating.note,
    'updatedAt', v_rating.updated_at
  );
end $$;

-- ---------------------------------------------------------------- privileges and row level security

revoke execute on function public.app_rate(uuid, text, integer, text, text, text) from public;
grant execute on function public.app_rate(uuid, text, integer, text, text, text) to anon, authenticated;

alter table public.ratings enable row level security;
alter table public.rating_counts enable row level security;

-- Nothing is granted by default (20261028200000): signed-in users may read, and row level
-- security keeps it to admins; only app_rate writes. Anonymous clients get nothing.
grant select on public.ratings, public.rating_counts to authenticated;
create policy "admins read ratings" on public.ratings for select to authenticated using (private.is_admin());
create policy "admins read rating counts" on public.rating_counts for select to authenticated using (private.is_admin());

-- ---------------------------------------------------------------- retention (privacy policy)

-- As in 20261028200000, plus the ratings not changed for 24 months (their totals stay in
-- rating_counts). An installation's deletion takes its ratings with it.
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
  delete from public.ratings where updated_at < now() - interval '24 months';
end $$;
