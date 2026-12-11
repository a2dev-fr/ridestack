-- Version ratings: app_rate, its limits, the totals, access rules and retention.
-- Run with `supabase test db` (local stack). Everything runs in a transaction rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

-- Fixtures: two installations, an admin and a plain user.
\set app1 '''55555555-5555-4555-8555-555555555555'''
\set app2 '''66666666-6666-4666-8666-666666666666'''
\set secret1 '''eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'''
\set secret2 '''fffffffffffffffffffffffffffffffffffffffffff'''

insert into auth.users (id, email) values
  ('bbbbbbbb-0000-4000-8000-000000000001', 'ratings-admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'ratings-user@example.com');
insert into public.admins (user_id, email) values ('bbbbbbbb-0000-4000-8000-000000000001', 'ratings-admin@example.com');

-- ---------------------------------------------------------------- as the app (anon)
set local role anon;

select is(
  public.app_rate(:app1, :secret1, 4, null, '1.1.0', 'store') - 'updatedAt',
  '{"release": "1.1", "stars": 4, "note": ""}'::jsonb,
  'a new installation rates the release of its version'
);
select is(
  public.app_rate(:app1, :secret1, 5, null, '1.1.2', 'store') ->> 'release', '1.1',
  'a patch rates the same release'
);
select is(
  public.app_rate(:app1, :secret1, 5, '  Search every queue at once  ', '1.1.2', 'store') ->> 'note',
  'Search every queue at once',
  'a note is saved, trimmed'
);
select is(
  public.app_rate(:app1, :secret1, 3, null, '1.1.2', 'store') ->> 'note',
  'Search every queue at once',
  'changing the stars without a note keeps the note'
);
select is(
  public.app_rate(:app1, :secret1, 3, '', '1.1.2', 'store') ->> 'note', '',
  'an empty note removes it'
);
select is(
  public.app_rate(:app1, :secret1, 2, null, '1.2.0-beta.1', 'store') ->> 'release', '1.2',
  'the next release gets its own rating'
);
select is(
  public.app_rate(:app2, :secret2, 5, null, '1.1.0', 'dev') ->> 'stars', '5',
  'a second installation rates'
);

select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, %L, %L)', :app1, :secret1, 6, '1.1.0', 'store'),
  'PT400', 'Choose from 1 to 5 stars.',
  'more than 5 stars is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, %L, %L)', :app1, :secret1, 0, '1.1.0', 'store'),
  'PT400', 'Choose from 1 to 5 stars.',
  'no star is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, %L, %L)', :app1, :secret1, 4, 'latest', 'store'),
  'PT400', 'Invalid version.',
  'a version without major.minor is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, null, %L)', :app1, :secret1, 4, 'store'),
  'PT400', 'Invalid version.',
  'a missing version is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, %L, null)', :app1, :secret1, 4, '1.1.0'),
  'PT400', 'Invalid channel.',
  'a missing channel is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, %L, %L, %L)', :app1, :secret1, 4, repeat('x', 281), '1.1.0', 'store'),
  'PT400', 'The note is too long.',
  'a note over 280 characters is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, %L, %L, %L)', :app1, :secret1, 4,
         'Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=a;SharedAccessKey=b', '1.1.0', 'store'),
  'PT400', 'Remove the connection string or key before sending.',
  'a connection string in the note is refused'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, %L, %L, %L)', :app1, :secret1, 4,
         'DefaultEndpointsProtocol=https;AccountName=x;AccountKey=abc123', '1.1.0', 'store'),
  'PT400', 'Remove the connection string or key before sending.',
  'the note refuses every secret feedback refuses (private.has_secret)'
);
select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, %L, %L)', :app1, :secret2, 4, '1.1.0', 'store'),
  'PT403', 'Unknown installation.',
  'a wrong secret is refused'
);

select throws_ok('select count(*) from public.ratings', '42501', null, 'anon cannot read ratings');
select throws_ok('select count(*) from public.rating_counts', '42501', null, 'anon cannot read the totals');
select throws_ok(
  format('insert into public.ratings (install_id, release, stars, first_stars, channel) values (%L, %L, 5, 5, %L)',
         :app2, '1.3', 'store'),
  '42501', null,
  'anon cannot write ratings directly'
);

-- ---------------------------------------------------------------- what was stored (as the owner)
reset role;
select is(
  (select array[first_stars, stars] from public.ratings where install_id = :app1 and release = '1.1'),
  array[4, 3]::smallint[],
  'the first stars are kept beside the current ones'
);
select is(
  (select app_version from public.ratings where install_id = :app1 and release = '1.1'),
  '1.1.2',
  'the last change says which patch it came from'
);
select is(
  (select array_agg(count order by stars) from public.rating_counts where release = '1.1' and channel = 'store'),
  array[1, 0, 0]::integer[],
  'the totals follow each change: one 3-star rating left for 1.1 on the Store'
);
select is(
  (select count from public.rating_counts where release = '1.1' and channel = 'dev' and stars = 5),
  1,
  'the totals are kept per channel'
);

update public.ratings set change_day_count = 30 where install_id = :app1 and release = '1.1';
set local role anon;
select throws_ok(
  format('select public.app_rate(%L, %L, %s, null, %L, %L)', :app1, :secret1, 4, '1.1.2', 'store'),
  'PT429', 'This installation has changed its rating too often today. Try again tomorrow.',
  'changes are limited to 30 a day'
);

-- ---------------------------------------------------------------- signed-in users
reset role;
set local request.jwt.claims to '{"sub": "bbbbbbbb-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select is((select count(*) from public.ratings)::int, 0, 'a signed-in non-admin sees no rating');

reset role;
set local request.jwt.claims to '{"sub": "bbbbbbbb-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal2"}';
set local role authenticated;
select ok(
  (select count(*) from public.ratings where install_id in (:app1, :app2)) = 3,
  'an admin reads ratings'
);
select throws_ok(
  format('update public.ratings set stars = 1 where install_id = %L', :app2),
  '42501', null,
  'an admin cannot change a rating'
);

-- ---------------------------------------------------------------- retention
reset role;
update public.ratings set updated_at = now() - interval '25 months' where install_id = :app1 and release = '1.2';
select lives_ok('select private.apply_retention()', 'the retention job runs');
select is(
  (select count(*) from public.ratings where install_id = :app1 and release = '1.2')::int
    + (select count from public.rating_counts where release = '1.2' and channel = 'store' and stars = 2),
  1,
  'a rating unchanged for 24 months is deleted, its total stays'
);

select * from finish();
rollback;
