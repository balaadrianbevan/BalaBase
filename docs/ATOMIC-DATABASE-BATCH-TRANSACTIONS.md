# Atomic database batch transactions

Endpoint: `POST /api/database/projects/{projectId}/transactions`

The request body contains an `operations` array of 1–50 record writes. Supported operations are `create`, `update`, and `delete`; each identifies a collection, and update/delete also identify a record. Create/update operations include a record-data object.

Owners and editors are authorized by the `record:batch-write` permission. Project API keys use the existing `database:write` scope. Requests remain subject to the database API's 64 KiB body limit.

All operations execute within one storage transaction. A missing collection/record or schema validation failure rolls back the entire batch. The route returns `atomic: true` only when a transaction-aware storage coordinator is present; unsupported adapters fail closed with `503 TRANSACTIONS_UNAVAILABLE`.

JavaScript SDK:

```js
await client.database.batch(projectId, operations, { timeoutMs: 10000, signal });
```

Request cancellation does not claim to reverse a transaction that has already committed on the server.
