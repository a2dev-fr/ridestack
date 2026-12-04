-- Accounts: signing the app in with a device code, the licence, the free months, the device
-- limit, and who may read or change what. Run with `supabase test db` (local stack). Everything
-- runs in a transaction rolled back at the end (so now() is the same everywhere).
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

-- Fixtures: three users who sign in on the website, and an admin.
insert into auth.users (id, email, raw_user_meta_data) values
  ('dddddddd-0000-4000-8000-000000000001', 'alice@example.com', '{"full_name": "Alice Martin"}'),
  ('dddddddd-0000-4000-8000-000000000002', 'bob@example.com', '{"user_name": "bob"}'),
  ('dddddddd-0000-4000-8000-000000000003', 'carol@example.com', '{}'),
  ('dddddddd-0000-4000-8000-000000000004', 'accounts-admin@example.com', '{}');
insert into public.admins (user_id, email) values ('dddddddd-0000-4000-8000-000000000004', 'accounts-admin@example.com');

-- ---------------------------------------------------------------- the app starts sign-ins (anon)
set local request.headers to '{"x-forwarded-for": "203.0.113.7"}';
set local role anon;

select r ->> 'deviceCode' as dc1, r ->> 'userCode' as uc1, r ->> 'interval' as interval1
  from public.app_device_start('ALEX-PC', 'windows', '0.2.0', 'dev') r \gset
select r ->> 'deviceCode' as dc2, r ->> 'userCode' as uc2 from public.app_device_start('Laptop', 'windows') r \gset
select r ->> 'deviceCode' as dc3, r ->> 'userCode' as uc3 from public.app_device_start('Build box', 'linux') r \gset
select r ->> 'deviceCode' as dc4, r ->> 'userCode' as uc4 from public.app_device_start('Fourth', 'macos') r \gset
select r ->> 'deviceCode' as dc5, r ->> 'userCode' as uc5 from public.app_device_start('Late', 'windows') r \gset

select ok(:'dc1' ~ '^[A-Za-z0-9_-]{43}$', 'the device code is 32 random bytes, base64url');
select ok(:'uc1' ~ '^[2-9A-HJKMNP-TV-Z]{8}$', 'the user code is 8 unambiguous characters');
select is(:'interval1'::text, '5', 'the app polls every 5 seconds');
select throws_ok(
  $$select public.app_device_start('PC', 'amiga')$$,
  'PT400', 'Invalid platform.',
  'an unknown platform is refused'
);
select is(public.app_device_poll(:'dc1') ->> 'status', 'pending', 'a new code is pending');
select is(public.app_device_poll('not-a-code') ->> 'status', 'expired', 'an unknown code reads as expired');
select throws_ok($$select public.account_device_request('ABCD-EFGH')$$, '42501', null, 'anon cannot read a code');
select throws_ok($$select public.account_get()$$, '42501', null, 'anon has no account');
select throws_ok($$select count(*) from public.devices$$, '42501', null, 'anon cannot read devices');
select throws_ok($$select count(*) from private.device_codes$$, '42501', null, 'anon cannot read the codes');

-- ---------------------------------------------------------------- Alice approves it on busrider.app/activate
reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000001", "role": "authenticated"}';
set local role authenticated;

select is(
  public.account_device_request(lower(left(:'uc1', 4) || '-' || right(:'uc1', 4))) ->> 'name', 'ALEX-PC',
  'a code is found however it is typed, with the device it names'
);
select is(public.account_device_request('ZZZZZZZZ') ->> 'status', 'unknown', 'a wrong code is unknown');
select is(public.account_device_approve(:'uc1') ->> 'status', 'approved', 'Alice approves the sign-in');
select is(
  (select display_name from public.accounts where id = 'dddddddd-0000-4000-8000-000000000001'), null,
  'a signed-in user cannot read the accounts table'
);

reset role;
select is(
  (select display_name from public.accounts where id = 'dddddddd-0000-4000-8000-000000000001'), 'Alice Martin',
  'the account is created from the Supabase user, with their name'
);

-- ---------------------------------------------------------------- the app gets its token, then its licence (anon)
set local role anon;
select r ->> 'status' as poll_status, r ->> 'deviceToken' as token1, r ->> 'deviceId' as device1
  from public.app_device_poll(:'dc1') r \gset
select is(:'poll_status'::text, 'approved', 'the next poll is approved');
select ok(:'token1' ~ '^[A-Za-z0-9_-]{43}$', 'with a device token');
select is(public.app_device_poll(:'dc1') ->> 'status', 'expired', 'the token is given once');

select public.app_device_licence(:'token1', '0.2.0', 'dev') as licence1 \gset
select is((:'licence1'::jsonb) ->> 'deviceId', :'device1', 'the licence names its device');
select is((:'licence1'::jsonb) -> 'account' ->> 'email', 'alice@example.com', 'and its account');
select is((:'licence1'::jsonb) ->> 'plan', 'free', 'a new account is Free');
select is(((:'licence1'::jsonb) -> 'trial' ->> 'available')::boolean, true, 'with its free months available');
select is(
  ((:'licence1'::jsonb) ->> 'validUntil')::timestamptz, now() + interval '14 days',
  'a licence is valid 14 days'
);
select throws_ok(
  $$select public.app_device_licence('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')$$,
  'PT401', 'This device is signed out.',
  'an unknown token is signed out'
);

select is(public.app_start_trial(:'token1') ->> 'plan', 'pro', 'starting the free months gives Pro');
select is(
  (public.app_device_licence(:'token1') -> 'subscription' ->> 'endsAt')::timestamptz, now() + interval '90 days',
  'for 90 days'
);
select throws_ok(
  format('select public.app_start_trial(%L)', :'token1'),
  'PT409', 'This account already has Pro.',
  'the free months start once'
);

-- ---------------------------------------------------------------- 3 devices per account
reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000001", "role": "authenticated"}';
set local role authenticated;
select is(public.account_device_approve(:'uc2') ->> 'status', 'approved', 'a second device');
select is(public.account_device_approve(:'uc3') ->> 'status', 'approved', 'a third device');
select throws_ok(
  format('select public.account_device_approve(%L)', :'uc4'),
  'PT409', null,
  'not a fourth'
);
select is((public.account_get() -> 'devices' -> 0 ->> 'name'), 'ALEX-PC', 'Alice sees her signed-in device');

-- ---------------------------------------------------------------- Bob says "it wasn't me"
reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select is(public.account_device_request(:'uc2') ->> 'status', 'unknown', 'a code another account approved is unknown');
select is(public.account_device_deny(:'uc4') ->> 'status', 'denied', 'Bob denies a sign-in');
reset role;
set local role anon;
select is(public.app_device_poll(:'dc4') ->> 'status', 'denied', 'the app is told');

-- ---------------------------------------------------------------- expired codes
reset role;
update private.device_codes set expires_at = now() - interval '1 second' where user_code = :'uc5';
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select is(public.account_device_approve(:'uc5') ->> 'status', 'unknown', 'an expired code cannot be approved');
reset role;
set local role anon;
select is(public.app_device_poll(:'dc5') ->> 'status', 'expired', 'and the app is told');

-- ---------------------------------------------------------------- wrong codes: 10 an hour
reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000003", "role": "authenticated"}';
set local role authenticated;
do $$ begin for i in 1..10 loop perform public.account_device_request('WRONG' || i); end loop; end $$;
select throws_ok(
  $$select public.account_device_request('WRONG')$$,
  'PT429', null,
  'the 11th wrong code in an hour is refused'
);

-- ---------------------------------------------------------------- signing out
reset role;
set local role anon;
select r ->> 'deviceToken' as token2 from public.app_device_poll(:'dc2') r \gset
select lives_ok(format('select public.app_device_sign_out(%L)', :'token2'), 'the app signs out');
select throws_ok(
  format('select public.app_device_licence(%L)', :'token2'),
  'PT401', null,
  'its token no longer works'
);

reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000001", "role": "authenticated"}';
set local role authenticated;
select is(
  jsonb_array_length(public.account_remove_device(:'device1'::uuid) -> 'devices'), 0,
  'Alice signs a device out from her account'
);
reset role;
set local role anon;
select throws_ok(
  format('select public.app_device_licence(%L)', :'token1'),
  'PT401', null,
  'that device is signed out'
);

-- ---------------------------------------------------------------- admins
reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select throws_ok(
  $$insert into public.subscriptions (account_id, source) values ('dddddddd-0000-4000-8000-000000000002', 'manual')$$,
  '42501', null,
  'a user cannot give themselves Pro'
);

reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000004", "role": "authenticated", "aal": "aal2"}';
set local role authenticated;
select lives_ok(
  $$insert into public.subscriptions (account_id, source, note) values ('dddddddd-0000-4000-8000-000000000002', 'manual', 'Beta tester')$$,
  'an admin grants Pro'
);
select ok((select count(*) from public.accounts) >= 3, 'an admin reads accounts');

reset role;
set local request.jwt.claims to '{"sub": "dddddddd-0000-4000-8000-000000000002", "role": "authenticated"}';
set local role authenticated;
select is(public.account_get() ->> 'plan', 'pro', 'Bob has Pro, with no end');
select throws_ok($$select public.account_start_trial()$$, 'PT409', 'This account already has Pro.', 'so no free months');

select * from finish();
rollback;
