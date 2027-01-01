# BalaAI free inference gateway

This Worker adapts Cloudflare Workers AI to BalaBase's existing OpenAI-compatible
provider adapter. It keeps model execution behind a server-to-server shared
secret; browser-origin requests are rejected. The AI binding is not exposed to
the client.

## Cloudflare deployment

Create a Workers AI binding named `AI` and deploy `workers/balaai/index.js`
with compatibility date `2026-12-24`. Configure an encrypted Worker secret
named `BALABASE_SHARED_SECRET` containing a random value of at least 32
characters. Enable its `workers.dev` endpoint only after a subdomain exists.

The default model is `@cf/google/gemma-4-26b-a4b-it`, exposed internally as
`balabase-free-chat`. The alias keeps provider model validation compatible and
prevents arbitrary model selection. Model availability is subject to Cloudflare
account eligibility, capacity and its published free allocation of 10,000
Neurons per day. There is no unlimited free inference guarantee.

## BalaBase server configuration

Set these variables on the BalaBase backend only:

- `BALABASE_AI_OPENAI_COMPATIBLE_ENABLED=true`
- `BALABASE_AI_OPENAI_COMPATIBLE_BASE_URL=https://<workers-subdomain>.workers.dev/v1`
- `BALABASE_AI_OPENAI_COMPATIBLE_API_KEY=<same random secret>`
- `BALABASE_AI_OPENAI_COMPATIBLE_MODEL=balabase-free-chat`

Never put the shared secret in browser code, source control, dashboard HTML or
logs. Existing BalaBase project authorization and daily request quotas remain
in force. The Cloudflare daily Neuron allocation is a separate upstream limit.

## Tests

Run `node --test workers/balaai/index.test.js`. Tests use a mocked AI binding
and do not make external requests or consume inference quota.
