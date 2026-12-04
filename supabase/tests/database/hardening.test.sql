-- Hardening for 1.0 (migrations 20261028200000 and 20261028210000): the network of a request,
-- ceilings over all networks, secrets in feedback, retention, the audit log, and the second factor
-- admins need. Everything runs in a transaction rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

\set app1 '''31111111-1111-4111-8111-111111111111'''
\set app2 '''32222222-2222-4222-8222-222222222222'''
\set app3 '''33333333-3333-4333-8333-333333333333'''
\set app4 '''34444444-4444-4444-8444-444444444444'''
\set secret '''ccccccccccccccccccccccccccccccccccccccccccc'''
\set admin '''eeeeeeee-0000-4000-8000-000000000001'''

insert into auth.users (id, email) values (:admin, 'mfa-admin@example.com');
insert into public.admins (user_id, email) values (:admin, 'mfa-admin@example.com');

-- ---------------------------------------------------------------- the network of a request

select is(private.client_network(), 'local', 'outside a request, the network is local');
set local request.headers to '{"x-forwarded-for": "203.0.113.7, 10.0.0.1"}';
select is(private.client_network(), '203.0.113.7', 'it is the first X-Forwarded-For entry');
set local request.headers to '{"x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "203.0.113.9"}';
select is(private.client_network(), '203.0.113.9', 'CF-Connecting-IP comes first');
set local request.headers to '{"x-forwarded-for": "2001:db8:1:2:3:4:5:6"}';
select is(private.client_network(), '2001:db8:1:2::/64', 'an IPv6 address counts by its /64');
set local request.headers to '{"x-forwarded-for": "not-an-address"}';
select is(private.client_network(), 'unknown', 'anything that is not an address shares one bucket');
select matches(private.client_ip_hash(), '^[0-9a-f]{64}$', 'the network of the day is hashed');
select isnt(
  private.client_ip_hash(),
  encode(extensions.digest('unknown:' || current_date::text, 'sha256'), 'hex'),
  'with a secret key: a plain hash of the network and the day is not enough to find it'
);

-- ---------------------------------------------------------------- ceilings over all networks

update private.limits
   set value = (select coalesce(sum(count), 0) from private.registrations where day = current_date) + 2
 where name = 'installs_per_day';
set local role anon;
set local request.headers to '{"x-forwarded-for": "192.0.2.1"}';
select lives_ok(format('select public.app_get_state(%L, %L)', :app1, :secret), 'a new installation registers');
set local request.headers to '{"x-forwarded-for": "192.0.2.2"}';
select lives_ok(format('select public.app_get_state(%L, %L)', :app2, :secret), 'another one, from another network');
set local request.headers to '{"x-forwarded-for": "192.0.2.3"}';
select throws_ok(
  format('select public.app_get_state(%L, %L)', :app3, :secret),
  'PT429', 'Too many new installations today. Try again tomorrow.',
  'past the day''s ceiling, new installations wait, whatever their network'
);
select lives_ok(format('select public.app_get_state(%L, %L)', :app1, :secret), 'a known installation goes on');

-- ---------------------------------------------------------------- feedback

reset role;
update private.limits
   set value = (select count(*) from public.feedback
                 where created_at >= (now() at time zone 'utc')::date::timestamp at time zone 'utc')::int + 1
 where name = 'feedback_per_day';
set local role anon;
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L)', :app1, :secret, 'bug', 'It fails', 'amqps://bob:pa/ss@mq.example.com'),
  'PT400', 'Remove the connection string or key before sending.',
  'an address with its password is refused'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L)', :app1, :secret, 'bug', 'Token',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'),
  'PT400', 'Remove the connection string or key before sending.',
  'a JSON Web Token is refused'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L)', :app1, :secret, 'bug', 'Storage',
    'DefaultEndpointsProtocol=https;AccountName=a;AccountKey=xyz==;'),
  'PT400', 'Remove the connection string or key before sending.',
  'an Azure storage key is refused'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L)', :app1, :secret, 'bug', 'RabbitMQ', 'Host=h;Username=bob;Password=hunter2'),
  'PT400', 'Remove the connection string or key before sending.',
  'a connection string''s password is refused'
);
select lives_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L, %L)', :app1, :secret, 'bug', 'Live stops',
    'at http://localhost:5173/@fs/C:/x.js:1:2, see https://github.com/a2dev-fr/busrider; password field is empty'),
  'a stack, plain addresses and the word password are fine'
);
select throws_ok(
  format('select public.app_send_feedback(%L, %L, %L, %L)', :app2, :secret, 'idea', 'One more'),
  'PT429', 'Busrider has received too much feedback today. Try again tomorrow.',
  'past the day''s ceiling, feedback waits'
);

-- ---------------------------------------------------------------- retention

reset role;
insert into public.installs (id, secret_hash, last_seen_at) values (:app4, 'x', now() - interval '25 months');
insert into public.feedback (install_id, kind, summary) values (:app4, 'other', 'Kept, unlinked')
  returning id as old_feedback \gset
select lives_ok('select private.apply_retention()', 'the nightly retention runs');
select is((select count(*) from public.installs where id = :app4)::int, 0, 'an installation unseen for 24 months is deleted');
select is(
  (select install_id::text from public.feedback where id = :'old_feedback'), null::text,
  'its feedback stays, unlinked'
);
select is((select count(*) from public.installs where id = :app1)::int, 1, 'a recent installation stays');

-- ---------------------------------------------------------------- the audit log

set local request.jwt.claims to '{"sub": "eeeeeeee-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal2"}';
set local role authenticated;
select lives_ok(
  $$insert into public.app_releases (channel, version, published_at) values ('store', '9.9.9', now())$$,
  'an admin with the second factor publishes a release'
);
reset role;
select is(
  (select actor from private.audit_log where table_name = 'app_releases' order by id desc limit 1),
  :admin::uuid,
  'the change is logged with its author'
);
select is(
  (select aal from private.audit_log where table_name = 'app_releases' order by id desc limit 1), 'aal2',
  'and the assurance level of their session'
);

-- ---------------------------------------------------------------- admins' second factor

set local request.jwt.claims to '{"sub": "eeeeeeee-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal1"}';
set local role authenticated;
select is((select count(*) from public.admins where user_id = :admin)::int, 1, 'with the email code alone, an admin sees their admin row');
select is(private.is_admin(), false, 'but is no admin yet');
select is((select count(*) from public.installs)::int, 0, 'reads no installation');
select is((select count(*) from public.feedback)::int, 0, 'reads no feedback');
select throws_ok(
  $$insert into public.app_releases (channel, version, published_at) values ('store', '9.9.8', now())$$,
  '42501', null,
  'and cannot publish a release'
);
reset role;
set local request.jwt.claims to '{"sub": "eeeeeeee-0000-4000-8000-000000000001", "role": "authenticated", "aal": "aal2"}';
set local role authenticated;
select is(private.is_admin(), true, 'with the second factor, the admin is an admin');
select ok((select count(*) from public.installs) > 0, 'and reads installations');

-- ---------------------------------------------------------------- admin functions

reset role;
set local role anon;
select throws_ok('select public.admin_versions_seen()', '42501', null, 'admin_versions_seen is not for anon');

select * from finish();
rollback;
