-- Ridestack has no accounts and no Pro plan any more (it is free software): drop what
-- 20261027120000_accounts.sql created for them. The app never called it in a release, and the
-- tables were empty in production when this was written. Kept: private.client_ip_hash (rate
-- limits of feedback and votes), private.touch_updated_at and private.is_admin (the website's
-- admin), which other migrations use.

select cron.unschedule('busrider-account-retention')
 where exists (select 1 from cron.job where jobname = 'busrider-account-retention');

drop function if exists private.apply_account_retention();

drop function if exists public.app_device_start(text, text, text, text);
drop function if exists public.app_device_poll(text);
drop function if exists public.app_device_licence(text, text, text);
drop function if exists public.app_start_trial(text);
drop function if exists public.app_device_sign_out(text);
drop function if exists public.account_device_request(text);
drop function if exists public.account_device_approve(text);
drop function if exists public.account_device_deny(text);
drop function if exists public.account_get();
drop function if exists public.account_remove_device(uuid);
drop function if exists public.account_start_trial();

drop function if exists private.code_json(private.device_codes, uuid);
drop function if exists private.find_user_code(uuid, text);
drop function if exists private.start_trial(uuid);
drop function if exists private.licence(public.devices);
drop function if exists private.plan_json(uuid);
drop function if exists private.device_of(text);
drop function if exists private.ensure_account();
drop function if exists private.device_limit();
drop function if exists private.trial_offer();
drop function if exists private.normalize_user_code(text);
drop function if exists private.random_user_code();
drop function if exists private.random_token();
drop function if exists private.sha256(text);

drop table if exists private.code_misses;
drop table if exists private.device_starts;
drop table if exists private.device_codes;
drop table if exists public.devices;
drop table if exists public.subscriptions;
drop table if exists public.accounts;
