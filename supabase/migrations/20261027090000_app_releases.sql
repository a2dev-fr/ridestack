-- Busrider releases, per distribution channel, managed from the website's /admin (busrider-landing).
--
-- One row per version and channel. A release is optional, or required from a date with a
-- reason (security, data, compatibility): from then on, older versions of that channel ask
-- for the update (src/main/updates.ts: a banner, then a blocking screen once no connection is
-- open). A release counts once it is published on its channel: for the Store, after
-- Microsoft's certification.
--
-- The app reads them with app_get_releases(channel), anonymously: no installation id, nothing
-- written. Admins create, publish and require releases from /admin; admin_versions_seen
-- tells them how many known installations still run each version.

-- ---------------------------------------------------------------- table

create table public.app_releases (
  channel text not null default 'store' check (channel in ('store', 'installer')),
  version text not null check (version ~ '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$'),
  -- Null: not available yet (a draft, or waiting for the Store).
  published_at timestamptz,
  -- Null: optional. Set: older versions must update from then on (never before it is published).
  required_from timestamptz,
  reason text check (reason in ('security', 'data', 'compatibility')),
  -- What changed, shown in the app as plain text.
  notes text[] not null default '{}'
    check (cardinality(notes) <= 5 and char_length(array_to_string(notes, '')) <= 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (channel, version),
  constraint app_releases_required_has_reason check ((required_from is null) = (reason is null))
);
comment on table public.app_releases is
  'App versions per channel. published_at: available on the channel; required_from + reason: older versions must update.';

create trigger app_releases_updated_at before update on public.app_releases
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------- API for the desktop app

-- The channel's published releases, newest first: the last 20, plus every required one.
-- requiredFrom is when it actually applies: never before the release is published.
-- [{ version, publishedAt, requiredFrom | null, reason | null, notes: [text] }]
create function public.app_get_releases(p_channel text default 'store') returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(r.item order by r.sort desc), '[]'::jsonb)
  from (
    select string_to_array(version, '.')::int[] as sort,
           row_number() over (order by string_to_array(version, '.')::int[] desc) as rank,
           required_from,
           jsonb_build_object(
             'version', version,
             'publishedAt', published_at,
             'requiredFrom', case when required_from is not null then greatest(required_from, published_at) end,
             'reason', reason,
             'notes', to_jsonb(notes)
           ) as item
    from public.app_releases
    where channel = p_channel and published_at <= now()
  ) r
  where r.rank <= 20 or r.required_from is not null;
$$;

-- ---------------------------------------------------------------- for /admin

-- Known installations of a channel per app version: [{ version, count }]. Only installations
-- that used Feedback & roadmap are known (the app registers nowhere else), so this is a lower
-- bound. Runs as the caller: row level security leaves it empty for anyone but an admin.
create function public.admin_versions_seen(p_channel text default 'store') returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('version', v.app_version, 'count', v.n)), '[]'::jsonb)
  from (
    select app_version, count(*)::int as n
    from public.installs
    where channel = p_channel and app_version is not null
    group by app_version
  ) v;
$$;

-- ---------------------------------------------------------------- privileges and row level security

revoke execute on function public.app_get_releases(text) from public;
revoke execute on function public.admin_versions_seen(text) from public;
grant execute on function public.app_get_releases(text) to anon, authenticated;
grant execute on function public.admin_versions_seen(text) to authenticated;

alter table public.app_releases enable row level security;

-- Anonymous clients get nothing from the table: the app goes through app_get_releases.
revoke all on public.app_releases from anon;

-- Admins: releases in full.
create policy "admins manage releases" on public.app_releases for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
