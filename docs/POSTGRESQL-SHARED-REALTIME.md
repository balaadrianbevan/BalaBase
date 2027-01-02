# PostgreSQL shared realtime fan-out

BalaBase retains Server-Sent Events (SSE) as its browser transport. The optional
PostgreSQL shared event store adds cross-instance fan-out and shared replay
history using a dedicated table and PostgreSQL `LISTEN/NOTIFY`.

## Opt-in configuration

Set `BALABASE_REALTIME_SHARED_POSTGRES=true` only when
`BALABASE_AUTH_DATABASE_URL` points to an independently provisioned PostgreSQL
database that is reachable by every BalaBase instance and grants the application
role permission to create the `balabase_realtime` schema, tables and index.

Optional:
- `BALABASE_REALTIME_RETENTION_LIMIT`: retained event count, 100–1,000,000;
  defaults to 100,000.

The realtime store reuses the existing authentication PostgreSQL pool. It does
not create a new paid service or own/close that pool. A dedicated checked-out
connection is held for `LISTEN` and released during graceful shutdown.

If the listener connection ends unexpectedly, the store retries the
subscription using bounded exponential backoff. Shutdown cancels pending
reconnects. The health inventory reports whether the listener is connected
and whether another retry is scheduled. Publishing remains fail-closed if
PostgreSQL persistence itself is unavailable.

## Delivery and recovery semantics

- Publishing is persisted in PostgreSQL before the local broker reports success.
- PostgreSQL transaction commit makes the event and notification visible
  together; remote instances receive notifications and deliver to their local
  SSE subscribers.
- The originating instance ignores its own notification and delivers locally
  once. A bounded event-ID cache suppresses duplicate remote deliveries.
- SSE reconnect replay reads from the shared PostgreSQL event history.
- Project and topic scope are part of every replay query and cursor lookup.
- Payload size, project/topic identifiers, event types and UUIDs are validated.
- The shared event table is pruned to the configured retention window.
- If PostgreSQL is unavailable while this mode is enabled, publishing fails
  closed rather than silently degrading to local-only fan-out.

This is cross-instance event delivery, not a guarantee of exactly-once
application processing. Consumers should remain idempotent. PostgreSQL
`LISTEN/NOTIFY` is a wake-up channel; retained event history is the replay
source after reconnects. An SSE client that remained connected while an
instance's listener was disconnected must reconnect to request replay of
events missed during that interruption. The existing local SQLite event
history remains available when shared mode is disabled.

## Security and operational boundary

The feature is disabled by default. Do not enable it until the database role,
network access, backup policy, retention and connection budget have been
reviewed. The current staging deployment remains single-instance unless this
flag is explicitly enabled. Shared realtime does not change the current
SQLite-based core database, file metadata or function queue.
