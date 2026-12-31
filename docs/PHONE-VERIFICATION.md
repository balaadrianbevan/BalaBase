# Phone ownership verification

BalaBase supports phone ownership verification through an optional trusted delivery adapter. The verification lifecycle is deliberately disabled until an operator configures a provider.

## Required configuration when enabling delivery

- `BALABASE_PHONE_DELIVERY_MODULE`: absolute path to a trusted ESM module exporting `createPhoneDelivery()`. The factory returns an object with `sendPhoneVerification({ phoneNumber, code, expiresAt })`.
- `BALABASE_PHONE_VERIFICATION_SECRET`: a high-entropy secret containing at least 32 UTF-8 bytes. BalaBase uses it as an HMAC-SHA-256 key so a database-only disclosure does not permit an inexpensive offline search of six-digit codes.
- `BALABASE_PHONE_VERIFICATION_DATABASE_PATH`: optional path for the durable verification challenge database.
- `BALABASE_REQUIRE_VERIFIED_PHONE=true`: optional fail-closed sign-in enforcement. Enable only after a real delivery adapter is configured and verified.

Keep the delivery module and secret outside the repository, in the hosting platform's secret/configuration facility. Never commit the secret or log verification codes. Changing the HMAC secret invalidates outstanding verification codes; users can request new codes after the configured cooldown.

## Lifecycle and limits

Codes are six digits, expire after ten minutes, are single-use, and allow at most five failed confirmation attempts. Requests have a 60-second per-account cooldown and a maximum of five requests per rolling hour. Challenge values are stored as keyed hashes, and comparisons use constant-time byte comparison.

Unknown, inactive, and already-verified accounts receive a generic request response to reduce account enumeration. Delivery errors do not reveal provider details to callers; failed challenges are invalidated. The frontend must not claim that a code was delivered merely because the request endpoint returned its generic response.

## Operational status

Without a configured delivery adapter, the phone verification endpoints return an unavailable response. Phone-only account registration can be accepted, but ownership verification cannot be completed. Do not enable verified-phone sign-in enforcement until a real provider has been configured and end-to-end delivery has been tested. No SMS provider or paid service is activated by this code.
