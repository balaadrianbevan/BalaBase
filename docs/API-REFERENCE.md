# BalaBase HTTP API Reference — Phase 1

All routes are served by the BalaBase HTTP server. JSON endpoints expect `Content-Type: application/json`. Responses use JSON and no-store cache headers. Protected routes require the session cookie established by login and trusted project authorization.

## Health

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Checks the configured authentication, database, file, quota, audit, and optional migration dependencies. Returns 200 when healthy and 503 when unavailable/degraded. |

## Authentication

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register with email and password. |
| POST | `/api/auth/login` | Authenticate and establish an HTTP-only session cookie. |
| POST | `/api/auth/logout` | Revoke the active session and clear the cookie. |
| GET | `/api/auth/me` | Return the current authenticated user. |

State-changing authentication requests require an exact match with `BALABASE_ALLOWED_ORIGIN`. In production, secure cookies are enabled.

## Projects

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/projects` | List projects for the authenticated member. |
| POST | `/api/projects` | Create a project; ownership is assigned from trusted identity. |
| GET | `/api/projects/:projectId` | Read an authorized project. |
| PATCH | `/api/projects/:projectId` | Update the project name with the required permission. |
| DELETE | `/api/projects/:projectId` | Delete an authorized project with the required permission. |

## Database

The route family is:

`/api/database/projects/:projectId/collections`

| Method | Path suffix | Purpose |
|---|---|---|
| GET | `/collections` | List project collections. |
| POST | `/collections` | Create a collection. |
| GET | `/collections/:collectionId` | Read a collection. |
| DELETE | `/collections/:collectionId` | Delete a collection. |
| GET | `/collections/:collectionId/records` | List records. |
| POST | `/collections/:collectionId/records` | Create a record. |
| GET | `/collections/:collectionId/records/:recordId` | Read a record. |
| PATCH | `/collections/:collectionId/records/:recordId` | Update a record. |
| DELETE | `/collections/:collectionId/records/:recordId` | Delete a record. |

Record-list query options currently include `search`, `limit`, `sortField`, and `sortDirection`. The limit must be an integer from 1 to 100. Unsupported query parameters are rejected.

## File storage

The route family is:

`/api/storage/projects/:projectId/files`

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/storage/projects/:projectId/files` | Upload a file. Supply the filename in `X-File-Name`; the current maximum file size is 10 MB. |
| GET | `/api/storage/projects/:projectId/files` | List authorized project files. |
| GET | `/api/storage/projects/:projectId/files/:fileId` | Download an authorized file. |
| DELETE | `/api/storage/projects/:projectId/files/:fileId` | Delete an authorized file. |

Uploads are subject to project authorization, file validation, rate limiting, and quota enforcement.

## Shard migration

The migration route family is under:

`/api/database/projects/:projectId/migrations`

Migration services are disabled by default. They require explicit configuration, an allowed origin, trusted authentication/authorization, and persistent audit dependencies. Consult the migration service modules and tests before enabling any migration operation. Automatic traffic cutover and source deletion are not enabled.

## Common response behavior

- 401: missing or invalid session.
- 403: authenticated identity lacks required project permission.
- 404: route or resource not found.
- 405: method not allowed.
- 413: request body or file exceeds the configured limit.
- 415: unsupported content type.
- 429: rate limit exceeded where applicable.
- 503: required protection or dependency is unavailable.

This reference describes the currently implemented Phase 1 route surface. It is not a promise of compatibility for future API versions.
