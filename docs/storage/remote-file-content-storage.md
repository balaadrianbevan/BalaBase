# Remote file-content storage mode

BalaBase file storage accepts an injected `contentStore`. When one is present,
uploaded bytes are written to that remote provider first and are not copied to
the service's local content directory. Downloads read from the remote provider;
metadata remains in the separately configured metadata store.

The file snapshot service can read those remote bytes while creating a verified
snapshot paired with the database metadata backup. The snapshot is verified
locally before the existing remote backup upload step publishes it.

## Important boundaries

- Omitting `contentStore` preserves the existing local-filesystem mode.
- Supplying `contentStore` makes remote storage authoritative; there is no
  local fallback if the remote provider is unavailable.
- This code change does not enable Tigris or change any environment variable.
- Provider usage can incur charges if a provider's free allowance is exceeded.
  Do not activate a provider unless its current limits and billing controls
  have been checked by the account owner.
- Remote file bytes do not make local SQLite metadata durable. Production
  recovery still requires a durable active metadata/database provider and a
  tested restore process. A remote backup alone is not proof of that property.
