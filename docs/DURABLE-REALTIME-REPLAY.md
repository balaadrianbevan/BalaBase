# Durable realtime event replay

BalaBase stores published realtime events in a dedicated SQLite database at `BALABASE_REALTIME_EVENTS_DATABASE_PATH` (default `./data/balabase-realtime-events.sqlite`). The path is included in the persistent-storage boundary assessment.

Events are committed before in-process fan-out. If persistence fails, the publish request fails and no subscriber is told the event was accepted. The store keeps a bounded global history (default 100,000 events), with project/topic-scoped replay queries.

SSE clients can reconnect with `Last-Event-ID`; BalaBase replays subsequent events before flushing events received during replay. Replay is capped at 500 events per connection. Expired or mismatched cursors return `410 REPLAY_CURSOR_NOT_FOUND`.

This provides durable single-instance history, not multi-instance fan-out or distributed ordering. The event database must reside on persistent storage to survive host replacement.
