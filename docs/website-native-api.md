# Website connection to the independent BalaBase API

The dashboard no longer loads Firebase or Firestore. Its sign-in, registration,
session restoration and sign-out requests use the BalaBase HTTP API.

## Required deployment topology

The website is static HTML, while the BalaBase API is a Node.js service. GitHub
Pages cannot run that API. Before enabling the migrated login flow for visitors,
serve the API through the same origin as the website, preferably with a reverse
proxy, or use a custom website/API domain pair that is same-site.

The API host must:
- run `node src/api/server.js` with its persistent data directory mounted;
- set `BALABASE_ALLOWED_ORIGIN` to the exact browser origin;
- use HTTPS in production so the API can issue Secure, HttpOnly session cookies;
- keep the website and API same-site so browser cookie rules permit requests;
- retain its SQLite user, session, project and security databases across restarts.

By default the dashboard calls `/api/*` on its own origin. An optional
`window.BALABASE_API_BASE_URL` may be set before the dashboard module loads,
but it must point to a same-site HTTPS API origin; a cross-site API host will not
work with the current SameSite=Strict session cookies.

## Account transition

Firebase accounts and Firestore records are not automatically copied into
BalaBase. The independent authentication service has its own user store and
password hashing scheme. Existing users must not be switched over until an
account transition plan is approved and any required records are exported and
verified. Users may need to create a BalaBase account with a new password.
Never copy Firebase credentials or browser tokens into client-side storage.

## Verification

Run:

```sh
npm run test:website-no-firebase
```

The test prevents Firebase SDK/configuration references from being reintroduced
into `index.html` and checks that the dashboard uses the BalaBase auth endpoints.
