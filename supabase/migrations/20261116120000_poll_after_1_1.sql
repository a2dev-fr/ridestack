-- Busrider 1.1: a new poll replaces the first one. Five of its eight features are out (local brokers,
-- AI assistants, RabbitMQ, ActiveMQ and Artemis, who gets a message, Microsoft Entra ID), so every
-- installation votes again, for what is left and for new features.
--
-- The first poll is closed the way the website's admin closes one (src/apps/admin, winnerOf): winner the
-- option with the most votes, the first one in its order on a tie, none without votes. Its totals stay
-- in poll_counts; its individual votes go with the nightly retention, like those of any closed poll.
-- The three features carried over keep their ids (namespace-search, backup-before-purge, sessions), but
-- their votes start again from zero: votes belong to a poll.
--
-- The options are listed in order of priority. They keep the website's limits (src/shared/feedback.ts:
-- 8 options at most, ids of 40 characters, titles of 80, descriptions of 200) and use icons the app and
-- the website already draw.
--
-- Only the first poll is replaced, and only while it is the current one, still open, the only open
-- poll, and with the eight options of 20261027190000_poll_next_version: a poll edited or opened from the
-- website is left alone.

do $$
declare
  v_old public.polls;
  v_winner text;
  v_new uuid;
begin
  select p.* into v_old
    from public.polls p
   where p.id = (select current_poll_id from public.site_config where id = 1)
     and p.status = 'open'
     and jsonb_array_length(p.options) = 8
     and p.options @> '[{"id": "local-brokers"}, {"id": "ai-assistants"}, {"id": "other-brokers"},
                        {"id": "namespace-search"}, {"id": "backup-before-purge"}, {"id": "test-rules"},
                        {"id": "sessions"}, {"id": "entra-sign-in"}]'::jsonb
     and not exists (select 1 from public.polls o where o.status = 'open' and o.id <> p.id)
   for update;
  if not found then
    raise notice 'Poll left as it is: the current poll is not the first one, is closed, was edited, or another poll is open.';
    return;
  end if;

  select o.value ->> 'id' into v_winner
    from jsonb_array_elements(v_old.options) with ordinality as o (value, n)
    join public.poll_counts c on c.poll_id = v_old.id and c.option = o.value ->> 'id'
   where c.count > 0
   order by c.count desc, o.n
   limit 1;

  update public.polls
     set status = 'closed', closed_at = now(), winner = v_winner
   where id = v_old.id;

  insert into public.polls (title, status, opened_at, options)
  values (
    'Which feature should come after 1.1?',
    'open',
    now(),
    '[
      {"id": "namespace-search", "title": "Search a whole namespace", "description": "Find a message by id, label, body or property in every queue and subscription at once.", "icon": "mail"},
      {"id": "backup-before-purge", "title": "Restore purged messages", "description": "Busrider keeps a copy on your PC before each purge, delete or resubmit, so you can send the messages back.", "icon": "clock"},
      {"id": "sessions", "title": "Sessions", "description": "Browse the sessions of a session-enabled queue or subscription, read their messages and edit their state.", "icon": "channel"},
      {"id": "dead-letter-triage", "title": "Triage dead letters", "description": "Group dead letters by reason, type or property, then resubmit or remove one group at a time, or only those older than a date.", "icon": "filter"},
      {"id": "storage-explorer", "title": "The complete Storage Explorer", "description": "File shares, Data Lake folders and their ACLs, copies between accounts, access tiers and deleted blobs brought back.", "icon": "settings"},
      {"id": "event-hubs", "title": "Azure Event Hubs", "description": "Read events by partition from an offset or a time, send events, and see how far behind each consumer group is.", "icon": "plug"},
      {"id": "alerts", "title": "Alerts", "description": "Dead letters rising, a queue nearly full, a consumer stopped: a Windows notification, even with the window closed.", "icon": "megaphone"},
      {"id": "import-export", "title": "Import and export messages", "description": "Save the messages of a queue to JSON Lines or CSV, fields masked if you want, and send them to any queue later.", "icon": "sync"}
    ]'::jsonb
  )
  returning id into v_new;

  update public.site_config set current_poll_id = v_new where id = 1;
end $$;
