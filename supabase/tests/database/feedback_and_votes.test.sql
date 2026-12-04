-- Feature votes and feedback: app functions, limits and access rules.
-- Run with `supabase test db` (local stack). Everything runs in a transaction rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

-- Fixtures: two installations, the current poll (created by the migrations), an admin and a plain user.
\set app1 '''11111111-1111-4111-8111-111111111111'''
\set app2 '''22222222-2222-4222-8222-222222222222'''
\set secret1 '''aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'''
\set secret2 '''bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'''

insert into auth.users (id, email) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'admin@example.com'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'user@example.com');
insert into public.admins (user_id, email) values ('aaaaaaaa-0000-4000-8000-000000000001', 'admin@example.com');
select current_poll_id as poll_id from public.site_config \gset
select id as first_poll_id from public.polls where options @> '[{"id": "local-brokers"}]'::jsonb \gset
select coalesce((private.poll_json(:'poll_id') ->> 'total')::int, 0) as total0,
       coalesce((private.poll_json(:'poll_id') -> 'counts' ->> 'sessions')::int, 0) as sessions0,
       (select count(*) from public.feedback)::int as feedback0 \gset

-- ---------------------------------------------------------------- as the app (anon)
set local role anon;

select ok(
  (public.app_get_state(:app1, :secret1, '1.1.0', 'store') -> 'poll' ->> 'status') = 'open',
  'a new installation registers and sees the open poll'
);
select is(
  public.app_get_state(:app1, :secret1) ->> 'myVote', null,
  'no vote yet'
);
select throws_ok(
  format('select public.app_get_state(%L, %L)', :app1, :secret2),
  'PT403', 'Unknown installation.',
  'a wrong secret is refused'
);
select throws_ok(
  format('select public.app_get_state(%L, %L)', :app1, 'short'),
  'PT400', 'Invalid installation.',
  'a malformed secret is refused'
);

select is(
  public.app_vote(:app1, :secret1, :'poll_id', 'sessions') ->> 'myVote',
  'sessions',
  'an installation votes'
);
select throws_ok(
  format('select public.app_vote(%L, %L, %L, %L)', :app1, :secret1, :'poll_id', 'sessions'),
  'PT409', 'This installation has already voted.',
  'it cannot vote twice'
);
select throws_ok(
  format('select public.app_vote(%L, %L, %L, %L)', :app2, :secret2, :'poll_id', 'nope'),
  'PT400', 'Unknown option.',
  'an unknown option is refused'
);
select is(
  (public.app_vote(:app2, :secret2, :'poll_id', 'storage-explorer') -> 'poll' ->> 'total')::int,
  :total0 + 2,
  'a second installation votes, totals count both'
);
select is(
  (public.app_get_state(:app1, :secret1) -> 'poll' -> 'counts' ->> 'sessions')::int, :sessions0 + 1,
  'an installation that voted sees the counts'
);
select hasnt_function(
  'public', 'public_poll',
  'no public function serves the vote results: only the admins and the app that voted read them'
);
select is(
  array(select o ->> 'id' from jsonb_array_elements(public.app_get_state(:app1, :secret1) -> 'poll' -> 'options') o),
  array['namespace-search', 'backup-before-purge', 'sessions', 'dead-letter-triage', 'storage-explorer', 'event-hubs', 'alerts', 'import-export'],
  'the poll after 1.1 offers what is left and new features, in order of priority'
);
select is(
  public.app_vote('44444444-4444-4444-8444-444444444444', repeat('d', 43), :'poll_id', 'event-hubs') ->> 'myVote',
  'event-hubs',
  'a new feature can be voted for'
);
select throws_ok(
  format('select public.app_vote(%L, %L, %L, %L)', :app1, :secret1, :'poll_id', 'local-brokers'),
  'PT400', 'Unknown option.',
  'a feature released in 1.1 is no longer offered'
);
select throws_ok(
  format('select public.app_vote(%L, %L, %L, %L)', :app1, :secret1, :'first_poll_id', 'namespace-search'),
  'PT409', 'This vote is closed.',
  'the first poll no longer takes votes'
);

reset role;
select ok(
  (select status = 'closed' and closed_at is not null and winner is null from public.polls where id = :'first_poll_id'),
  'the first poll is closed, without a winner when nobody voted'
);
set local role anon;

select ok(
  public.app_send_feedback(:app1, :secret1, 'idea', 'Export dead-letter messages as CSV', 'Details', 'me@example.com') is not null,
  'an installation sends feedback'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L)', :app1, :secret1, 'idea', 'Another one'),
  'PT429', 'Wait a moment before sending another feedback.',
  'feedback is rate limited'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L)', :app2, :secret2, 'bug', 'Crash',
         'Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=a;SharedAccessKey=b'),
  'PT400', 'Remove the connection string or key before sending.',
  'connection strings are refused'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L)', :app2, :secret2, 'idea', ''),
  'PT400', 'Write a one-line summary.',
  'an empty summary is refused'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L, %L)', :app2, :secret2, 'idea', 'Hi', '', 'not-an-email'),
  'PT400', 'Enter a valid email or leave it empty.',
  'an invalid email is refused'
);

select throws_ok('select count(*) from public.feedback', '42501', null, 'anon cannot read feedback');
select throws_ok('select count(*) from public.installs', '42501', null, 'anon cannot read installations');
select throws_ok(
  format('insert into public.votes (poll_id, install_id, option) values (%L, %L, %L)',
         :'poll_id', :app2, 'sessions'),
  '42501', null,
  'anon cannot write votes directly'
);

-- ---------------------------------------------------------------- limits checked as the owner
reset role;
update public.installs set blocked = true where id = :app2;
set local role anon;
select throws_ok(
  format('select public.app_get_state(%L, %L)', :app2, :secret2),
  'PT403', 'This installation is blocked.',
  'a blocked installation is refused'
);
reset role;
update private.registrations set count = 20;
set local role anon;
select throws_ok(
  format('select public.app_get_state(%L, %L)', '33333333-3333-4333-8333-333333333333', repeat('c', 43)),
  'PT429', 'Too many new installations from this network today.',
  'new installations are limited per network and per day'
);

-- ---------------------------------------------------------------- signed-in users
reset role;
set local request.jwt.claims to '{"sub": "aaaaaaaa-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select is((select count(*) from public.feedback)::int, 0, 'a signed-in non-admin sees no feedback');

reset role;
set local request.jwt.claims to '{"sub": "aaaaaaaa-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal2"}';
set local role authenticated;
select is((select count(*) from public.feedback)::int, :feedback0 + 1, 'an admin reads feedback');
select lives_ok(
  'update public.feedback set status = ''triaged'', admin_note = ''Looked at it''',
  'an admin triages feedback'
);
select throws_ok(
  'update public.feedback set summary = ''rewritten''',
  '42501', null,
  'an admin cannot rewrite feedback'
);
select lives_ok(
  format('update public.installs set blocked = false where id = %L', :app2),
  'an admin unblocks an installation'
);

select * from finish();
rollback;
