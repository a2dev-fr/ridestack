-- App releases: what the app reads, the table's rules and who may change it.
-- Run with `supabase test db` (local stack). Everything runs in a transaction rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- Fixtures: an admin and a plain user; releases of the Store (published, required, a draft, one
-- published tomorrow) and of the installer; known installations.
insert into auth.users (id, email) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'releases-admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'releases-user@example.com');
insert into public.admins (user_id, email) values ('bbbbbbbb-0000-4000-8000-000000000001', 'releases-admin@example.com');

insert into public.app_releases (channel, version, published_at, required_from, reason, notes) values
  ('store', '1.1.0', now() - interval '30 days', null, null, '{"First Store version"}'),
  ('store', '1.2.0', now() - interval '2 days', now() - interval '5 days', 'security', '{"Message bodies are shown safely"}'),
  ('store', '1.10.0', null, now() + interval '7 days', 'data', '{}'),
  ('store', '1.3.0', now() + interval '1 day', null, null, '{}'),
  ('installer', '9.0.0', now() - interval '1 day', null, null, '{}');
select published_at as published_120 from public.app_releases where channel = 'store' and version = '1.2.0' \gset

insert into public.installs (id, secret_hash, app_version, channel) values
  ('cccccccc-0000-4000-8000-000000000001', 'x', '1.1.0', 'store'),
  ('cccccccc-0000-4000-8000-000000000002', 'x', '1.1.0', 'store'),
  ('cccccccc-0000-4000-8000-000000000003', 'x', '1.2.0', 'store'),
  ('cccccccc-0000-4000-8000-000000000004', 'x', '1.1.0', 'installer');

-- ---------------------------------------------------------------- as the app (anon)
set local role anon;

select is(
  jsonb_array_length(public.app_get_releases('store')), 2,
  'the app sees the published releases of its channel only'
);
select is(
  public.app_get_releases('store') -> 0 ->> 'version', '1.2.0',
  'newest first'
);
select is(
  (public.app_get_releases('store') -> 0 ->> 'requiredFrom')::timestamptz, :'published_120'::timestamptz,
  'a requirement never applies before the release is published'
);
select is(
  public.app_get_releases('store') -> 0 ->> 'reason', 'security',
  'a required release says why'
);
select is(
  public.app_get_releases('store') -> 1 ->> 'requiredFrom', null,
  'an optional release has no date'
);
select is(public.app_get_releases('nope'), '[]'::jsonb, 'an unknown channel has no release');

select throws_ok('select count(*) from public.app_releases', '42501', null, 'anon cannot read the table');
select throws_ok(
  'insert into public.app_releases (version, published_at) values (''2.0.0'', now())',
  '42501', null,
  'anon cannot add a release'
);

-- ---------------------------------------------------------------- the table's rules (as the owner)
reset role;
select throws_ok(
  'insert into public.app_releases (version, required_from) values (''2.0.0'', now())',
  '23514', null,
  'a requirement needs a reason'
);
select throws_ok(
  'insert into public.app_releases (version) values (''2.0'')',
  '23514', null,
  'a version is major.minor.patch'
);
select throws_ok(
  'insert into public.app_releases (version, notes) values (''2.0.0'', ''{a,b,c,d,e,f}'')',
  '23514', null,
  'at most 5 notes'
);

-- ---------------------------------------------------------------- signed-in users
set local request.jwt.claims to '{"sub": "bbbbbbbb-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select is((select count(*) from public.app_releases)::int, 0, 'a signed-in non-admin sees no release');
select throws_ok(
  'insert into public.app_releases (version) values (''2.0.0'')',
  '42501', null,
  'a signed-in non-admin cannot add a release'
);
select is(public.admin_versions_seen('store'), '[]'::jsonb, 'a non-admin sees no installation');

reset role;
set local request.jwt.claims to '{"sub": "bbbbbbbb-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal2"}';
set local role authenticated;
select lives_ok(
  'insert into public.app_releases (version, notes) values (''2.0.0'', ''{"Sessions"}'')',
  'an admin adds a release'
);
select lives_ok(
  'update public.app_releases set published_at = now(), required_from = now() + interval ''7 days'', reason = ''data'' where channel = ''store'' and version = ''2.0.0''',
  'an admin publishes it and makes it required'
);
select is(
  (select jsonb_object_agg(e ->> 'version', (e ->> 'count')::int) from jsonb_array_elements(public.admin_versions_seen('store')) e),
  '{"1.1.0": 2, "1.2.0": 1}'::jsonb,
  'an admin sees the known installations per version'
);

select * from finish();
rollback;
