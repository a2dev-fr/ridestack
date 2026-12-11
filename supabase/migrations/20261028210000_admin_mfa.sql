-- /admin asks for a second factor, the code of an authenticator app (TOTP): an admin's rights now
-- need a session that passed it (aal2). With the email code alone (aal1), a signed-in admin still
-- sees their row of public.admins, so the page knows to ask for the second factor, and nothing else:
-- no feedback, installation, poll, release or account.
--
-- Order of deployment: the website's /admin with its second-factor step first (busrider-landing),
-- each admin sets up their authenticator there, then this migration. The other way round, admins
-- see an empty /admin until the website asks for the code.
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.admins where user_id = auth.uid());
$$;
