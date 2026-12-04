-- What every migration must keep true: row level security on every table of public; nothing open
-- to anon but the app's functions; nothing of private reachable from the API but is_admin; every
-- SECURITY DEFINER function with its search_path fixed; and nothing granted by default on what a
-- migration creates in public. A new API function for the app goes in the list below.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

select is(
  array(
    select c.relname::text collate "C" from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
     order by 1
  ),
  '{}'::text[],
  'every table of public has row level security on'
);

select is(
  array(
    select c.relname::text collate "C" from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     order by 1
  ),
  '{}'::text[],
  'anon holds no right on a table or view of public'
);

select is(
  array(
    select distinct p.proname::text collate "C" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
     order by 1
  ),
  array[
    'app_device_licence', 'app_device_poll', 'app_device_sign_out', 'app_device_start',
    'app_get_releases', 'app_get_state', 'app_rate', 'app_send_feedback', 'app_start_trial', 'app_vote'
  ],
  'anon may call the app''s functions, nothing else'
);

select is(
  array(
    select c.relname::text collate "C" from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relkind in ('r', 'p', 'v', 'm')
       and (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
            or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))
     order by 1
  ),
  '{}'::text[],
  'no table of private is open to anon or authenticated'
);

select is(
  array(
    select distinct p.proname::text collate "C" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private'
       and (has_function_privilege('anon', p.oid, 'EXECUTE')
            or (has_function_privilege('authenticated', p.oid, 'EXECUTE') and p.proname <> 'is_admin'))
     order by 1
  ),
  '{}'::text[],
  'nothing of private is callable from the API but is_admin, by signed-in users'
);

select is(
  array(
    select (n.nspname || '.' || p.proname) collate "C" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prosecdef
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')
     order by 1
  ),
  '{}'::text[],
  'every SECURITY DEFINER function fixes its search_path'
);

-- As a migration would create it (migrations run as postgres).
set local role postgres;
create table public.invariants_probe (id integer);
reset role;
select is(
  has_table_privilege('anon', 'public.invariants_probe', 'SELECT')
    or has_table_privilege('authenticated', 'public.invariants_probe', 'SELECT'),
  false,
  'a new table of public gives anon and authenticated nothing until its migration grants it'
);

select * from finish();
rollback;
