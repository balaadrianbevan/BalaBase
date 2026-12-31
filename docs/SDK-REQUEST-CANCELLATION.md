# BalaBase JavaScript SDK request cancellation and timeouts

The JavaScript SDK applies a 30-second timeout to ordinary API requests by default. Pass `timeoutMs` to select a different limit (1–120,000 ms):

```js
await client.database.listCollections(projectId);
await client.database.listRecords(projectId, collectionId, {
  timeoutMs: 10000
});
```

For operations controlled by a UI or application lifecycle, pass an `AbortSignal`:

```js
const controller = new AbortController();

try {
  const result = await client.request("/api/projects", {
    signal: controller.signal,
    timeoutMs: 15000
  });
} finally {
  controller.abort();
}
```

A timeout raises `BalaBaseApiError` with code `REQUEST_TIMEOUT`; caller cancellation raises `REQUEST_ABORTED`. Network failures remain `NETWORK_ERROR`. Timeout and cancellation apply while waiting for the HTTP response. Streaming realtime subscriptions continue to use their own subscription-level `signal` and `close()` handle.

Timeouts are bounded to 1–120,000 milliseconds. They do not automatically retry writes, so a caller never receives a hidden duplicate-write retry from this feature.
