-- Vote results are no longer public. public_poll() served them to anyone holding the publishable
-- key, for the website's home page and its daily keepalive. The website no longer shows them, and
-- its keepalive reads app_get_releases() instead (a2dev-fr/busrider-landing). The results remain
-- for the admins (/admin, through the tables and row level security) and for the app, which shows
-- them to an installation once it has voted (app_get_state, app_vote).
drop function public.public_poll();
