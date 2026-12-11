-- Busrider 1.0: the open poll also offers the features of the next version (the roadmap's
-- "In progress"): local brokers, AI assistants (MCP), RabbitMQ, ActiveMQ and Artemis, namespace search,
-- restoring purged messages.
--
-- The options are listed in the roadmap's order of priority, and the three the poll had are
-- reworded (test-rules also takes the megaphone icon). Ids don't change, so votes already cast count
-- for the same features.
--
-- Only the first poll (created by 20261026190000_feedback_and_votes) is changed, and only while it is
-- the current one, still open and with its three options: a poll edited from the website is left alone.
-- The options keep the website's limits (src/shared/feedback.ts: 8 options at most, ids of 40
-- characters, titles of 80, descriptions of 200) and use icons the app and the website already draw.

do $$
declare
  v_count integer;
begin
  update public.polls p
     set options = '[
       {"id": "local-brokers", "title": "Local brokers", "description": "Run an Azure Service Bus namespace on your PC: empty, copied from a connection or from a file.", "icon": "plug"},
       {"id": "ai-assistants", "title": "AI assistants (MCP)", "description": "Claude, Codex or any MCP client reads your queues, then triages, resubmits and cleans up dead letters. PROD stays locked.", "icon": "lightbulb"},
       {"id": "other-brokers", "title": "RabbitMQ, ActiveMQ and Artemis", "description": "Browse and send messages on RabbitMQ, ActiveMQ Classic and Apache Artemis, in the same window as your Service Bus namespaces.", "icon": "plug"},
       {"id": "namespace-search", "title": "Search a whole namespace", "description": "From one search panel, find a message by id, label, body or property in every queue and subscription at once.", "icon": "mail"},
       {"id": "backup-before-purge", "title": "Restore purged messages", "description": "Busrider keeps a copy on your PC before each purge, delete or resubmit, so you can send the messages back.", "icon": "sync"},
       {"id": "test-rules", "title": "See who gets a message", "description": "Before you send or resubmit a message, see which subscriptions of the topic will receive it.", "icon": "megaphone"},
       {"id": "sessions", "title": "Sessions", "description": "Browse the sessions of a session-enabled entity and read or edit their state.", "icon": "channel"},
       {"id": "entra-sign-in", "title": "Sign in with Microsoft Entra ID", "description": "Reach every namespace your Microsoft account can open, with your Azure roles and no connection string to keep.", "icon": "person"}
     ]'::jsonb
   where p.id = (select current_poll_id from public.site_config where id = 1)
     and p.status = 'open'
     and jsonb_array_length(p.options) = 3
     and p.options @> '[{"id": "entra-sign-in"}, {"id": "sessions"}, {"id": "test-rules"}]'::jsonb;
  get diagnostics v_count = row_count;
  if v_count = 0 then
    raise notice 'Poll left as it is: the current poll is not the first one, is closed, or was edited.';
  end if;
end $$;
