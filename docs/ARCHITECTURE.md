# BalaBase Architecture — Phase 1

## Runtime composition

BalaBase currently runs as a Node.js HTTP service. The server composes independent modules rather than placing all persistence and authorization logic inside route handlers.

```text
HTTP clients
    |
HTTPS edge / reverse proxy (deployment responsibility)
    |
Node.js HTTP server
    |-- Authentication routes and session system
    |-- Project routes and project authorization
    |-- Database routes
    |     |-- Database API
    |     |-- Storage provider factory
    |     |-- Storage provider factory\n    |     |-- SQLite storage adapter (default)\n    |     |-- PostgreSQL storage adapter (opt-in, core records only)\n    |     |-- Provider-managed transaction context
    |-- File routes
    |     |-- File metadata SQLite store
    |     |-- Filesystem content store
    |     |-- Quota enforcement
    |-- Health endpoint
    |-- Optional shard migration services
          |-- Migration history
          |-- Recovery audit persistence
```

## Trust boundaries

- The authentication system validates session tokens and creates trusted security context.
- Project routes derive user identity from trusted context; they do not accept an owner identity from the request body.
- Database and file operations require project-scoped authorization before using the project owner's trusted storage identity.
- Restore and migration workflows have additional authorization, replay/revocation, audit, and recovery controls.
- The browser must not be treated as an authority for user IDs, project ownership, permissions, or migration state.

## Persistence boundaries

The integrated database provider is SQLite using Node.js `node:sqlite`. The server uses distinct persistent stores for core records, authentication/projects, file metadata, file quotas, migration history, and migration recovery audit. File contents are stored in the configured filesystem directory.

SQLite durability is configured and verified by the adapter. Transaction coordination serializes operations and contains selected failure conditions. Backup creation uses SQLite's online backup API and verifies the resulting backup before publishing it.

## Migration and recovery

Shard migration services are disabled unless explicitly configured. When enabled, they require explicit shard/source configuration and trusted authorization/audit dependencies. Migration code does not automatically cut over application routing or delete the source database.

Restore workflows are separate from ordinary request handling. They use backup verification, authorization gates, operation state/journals, audit evidence, and recovery coordination. Operators must validate the restored result before returning service to normal traffic.

## Current boundaries

This architecture is the Phase 1 backend foundation, not a claim that all Firebase-like products are implemented. SQLite is the currently integrated database provider; production multi-region replication, automatic failover, global traffic routing, hosted compute, managed AI inference, and large-scale capacity certification are outside the verified Phase 1 scope.
