# Phase 1 data flow and trust boundaries

This document records the intended and currently observed separation of data stores. Verify every item against the exact candidate commit during review.

## Authentication and authorization

The HTTP server composes `BalaBaseAuthenticationSystem`. The current authentication-system constructor creates SQLite user, session, and project stores by default. The PostgreSQL user/session/project adapter classes exist and have isolated test coverage, but their existence does not establish that the live server uses them.

The trusted session interface validates a session and exposes a trusted user ID. Project authorization is a separate service over the project store. Review all routes and ensure they never trust client-provided identity or role fields.

## Core database

The database runtime selects a configured provider. The current server contains an explicit fail-closed guard for PostgreSQL runtime activation while platform-wide storage and recovery are incomplete. Do not remove this guard without complete integration and recovery evidence.

## File storage

File metadata and quota adapters for PostgreSQL exist. File content is local by default; Tigris content storage is opt-in. A configured Tigris backup destination does not by itself prove that active file uploads use Tigris.

Review atomicity across quota reservation, content write, metadata insertion, deletion, and reconciliation.

## Backups and recovery

The recovery workflow includes SQLite backup targets, remote object upload/download, manifests, checksums, and an isolated Tigris restore drill. The drill's backup-age proxy and isolated restore-to-health duration are not equivalent to true committed-write RPO or full production RTO.

## Operational dependencies

At the recorded baseline, Render staging runs the older branch/commit, is on the Free plan without a persistent disk, and has no Render PostgreSQL instance. This environment cannot prove durable active database storage across host replacement.