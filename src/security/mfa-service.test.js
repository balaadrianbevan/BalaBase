import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteMfaStore } from "./mfa-store.js";
import { BalaBaseMfaService } from "./mfa-service.js";
import { generateTotpCode } from "./mfa-cryptography.js";

function setup() {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-mfa-service-"));
  const store = new SQLiteMfaStore(path.join(directory, "mfa.sqlite"));
  const service = new BalaBaseMfaService({
    store,
    encryptionKey: "44".repeat(32)
  });
  return { directory, store, service };
}

test("MFA enrollment confirms TOTP, returns one-time recovery codes, and blocks TOTP replay", () => {
  const { directory, store, service } = setup();
  try {
    const userId = "mfa-service-user";
    const enrollment = service.beginEnrollment(userId);
    assert.match(enrollment.otpauthUrl, /^otpauth:\/\/totp\//);
    const timestamp = 1_800_000_000_000;
    const code = generateTotpCode(enrollment.secret, timestamp);
    const result = service.confirmEnrollment(userId, code, timestamp);
    assert.equal(result.success, true);
    assert.equal(result.recoveryCodes.length, 10);
    assert.throws(
      () => service.beginEnrollment(userId),
      error => error.code === "MFA_ALREADY_ENABLED"
    );
    assert.equal(service.verifySecondFactor(userId, code, timestamp), false);
    const recovery = result.recoveryCodes[0];
    assert.equal(service.verifySecondFactor(userId, recovery, timestamp), true);
    assert.equal(service.verifySecondFactor(userId, recovery, timestamp), false);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA cannot be disabled without a valid second factor", async () => {
  const { directory, store, service } = setup();
  try {
    service.beginEnrollment("mfa-disable-user");
    await assert.rejects(
      () => service.disable("mfa-disable-user", "000000"),
      error => error.code === "MFA_VERIFICATION_REQUIRED"
    );
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA remains enabled when disablement omits authentication revocation", async () => {
  const { directory, store, service } = setup();
  try {
    const userId = "mfa-disable-requires-revocation";
    const enrollment = service.beginEnrollment(userId);
    const timestamp = 1_800_000_000_000;
    const enrollmentCode = generateTotpCode(enrollment.secret, timestamp);
    service.confirmEnrollment(userId, enrollmentCode, timestamp);
    const disableTimestamp = timestamp + 30_000;
    const disableCode = generateTotpCode(enrollment.secret, disableTimestamp);

    await assert.rejects(
      () => service.disable(userId, disableCode, undefined, disableTimestamp),
      error => error.code === "MFA_REVOCATION_REQUIRED"
    );
    assert.equal(store.get(userId)?.enabled, true);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA service requires an explicit encryption key", () => {
  const { directory, store } = setup();
  try {
    assert.throws(
      () => new BalaBaseMfaService({ store }),
      error => error.code === "MFA_ENCRYPTION_KEY_REQUIRED"
    );
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA remains enabled when authentication-session revocation fails during disablement", async () => {
  const { directory, store, service } = setup();
  try {
    const userId = "mfa-revocation-failure-user";
    const enrollment = service.beginEnrollment(userId);
    const timestamp = 1_800_000_000_000;
    const enrollmentCode = generateTotpCode(enrollment.secret, timestamp);
    service.confirmEnrollment(userId, enrollmentCode, timestamp);
    const disableTimestamp = timestamp + 30_000;
    const disableCode = generateTotpCode(enrollment.secret, disableTimestamp);

    await assert.rejects(
      service.disableWithRevocation(userId, disableCode, {
        revokeRefreshTokens: async () => {},
        revokeSessions: async () => { throw new Error("session store unavailable"); }
      }, disableTimestamp),
      /session store unavailable/
    );

    assert.equal(store.get(userId)?.enabled, true);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA is disabled only after refresh tokens and sessions are both revoked", async () => {
  const { directory, store, service } = setup();
  try {
    const userId = "mfa-revocation-order-user";
    const enrollment = service.beginEnrollment(userId);
    const timestamp = 1_800_000_000_000;
    const enrollmentCode = generateTotpCode(enrollment.secret, timestamp);
    service.confirmEnrollment(userId, enrollmentCode, timestamp);
    const disableTimestamp = timestamp + 30_000;
    const disableCode = generateTotpCode(enrollment.secret, disableTimestamp);
    const order = [];

    const result = await service.disableWithRevocation(userId, disableCode, {
      revokeRefreshTokens: async () => { order.push("refresh"); },
      revokeSessions: async () => { order.push("sessions"); }
    }, disableTimestamp);

    assert.deepEqual(order, ["refresh", "sessions"]);
    assert.equal(result.success, true);
    assert.equal(store.get(userId), null);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
