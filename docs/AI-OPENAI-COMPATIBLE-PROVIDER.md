# OpenAI-compatible AI provider

BalaBase can connect its project-authorized AI generation API to an operator-selected
OpenAI-compatible chat-completions endpoint. This adapter is opt-in and does not
ship with a provider credential or make network calls unless explicitly enabled.

## Configuration

Set these environment variables on the BalaBase server:

- `BALABASE_AI_OPENAI_COMPATIBLE_ENABLED=true`
- `BALABASE_AI_OPENAI_COMPATIBLE_BASE_URL=https://provider.example/v1`
- `BALABASE_AI_OPENAI_COMPATIBLE_API_KEY=[provider credential]`
- `BALABASE_AI_OPENAI_COMPATIBLE_MODEL=[model identifier]`

The base URL must use HTTPS. Plain HTTP is accepted only for loopback development
hosts (`localhost`, `127.0.0.1`, or `[::1]`). URL credentials, query strings and
fragments are rejected. The provider credential is read only from the server
environment; it is never accepted from a client request or written to logs.

If the enabled flag is not exactly `true`, the adapter is not registered and AI
generation remains unavailable. If the operator explicitly enables it but omits
or misconfigures required values, startup fails closed rather than silently
running an incomplete integration.

## API

Authenticated project members with the `ai:use` permission can call:

`POST /api/ai/projects/{projectId}/generate`

with JSON fields `provider`, `prompt`, and optional `model`. Use
`openai-compatible` as the provider name. Existing project authorization,
atomic daily quota accounting, request timeout, and output-size limits remain
enforced by the AI request service.

The adapter uses the configured chat-completions route, sends the model and
prompt as a user message, caps requested output tokens from the configured
character limit, rejects malformed or oversized responses, and exposes only
sanitized provider errors to clients. Provider health checks use the endpoint's
models route and do not log response bodies or credentials.

## Verification

Run `npm run test:ai-openai-compatible-provider` for isolated adapter tests.
The full `npm test` suite also includes these tests. The tests use an injected
Fetch implementation and do not call a live provider or require credentials.
