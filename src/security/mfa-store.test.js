import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteMfaStore } from "./mfa-store.js";
import { generateTotpSecret, encryptTotpSecret, hashRecoveryCode } from "./mfa-cryptography.js";

test("MFA store persists encrypted pending credentials and enables one-time factors", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-mfa-"));
  const store = new SQLiteMfaStore(path.join(directory, "mfa.sqlite"));
  try {
    const userId = "mfa-user-1";
    const secret = generateTotpSecret();
    const encryptedSecret = encryptTotpSecret(secret, "22".repeat(32));
    store.savePending(userId, encryptedSecret);
    assert.equal(store.get(userId).enabled, false);
    assert.equal(store.activate(userId, [hashRecoveryCode("A".repeat(32))]), true);
    assert.equal(store.get(userId).enabled, true);
    assert.equal(store.consumeTotpCounter(userId, 100), true);
    assert.equal(store.consumeTotpCounter(userId, 100), false);
    assert.equal(store.consumeTotpCounter(userId, 99), false);
    const hash = hashRecoveryCode("A".repeat(32));
    assert.equal(store.consumeRecoveryCode(userId, hash), true);
    assert.equal(store.consumeRecoveryCode(userId, hash), false);
    store.disable(userId);
    assert.equal(store.get(userId), null);
    assert.equal(store.checkConnection(), true);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA enrollment activation is single-winner and cannot replace recovery codes", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-mfa-activation-race-"));
  const store = new SQLiteMfaStore(path.join(directory, "mfa.sqlite"));
  try {
    const userId = "mfa-activation-race-user";
    store.savePending(userId, encryptTotpSecret(generateTotpSecret(), "55".repeat(32)));
    const firstRecoveryHash = hashRecoveryCode("FIRST-RECOVERY-CODE-0000000001");
    const secondRecoveryHash = hashRecoveryCode("SECOND-RECOVERY-CODE-0000000002");
    assert.equal(store.activate(userId, [firstRecoveryHash], 1234), true);
    assert.throws(
      () => store.activate(userId, [secondRecoveryHash], 1234),
      /Pending MFA enrollment was not found/
    );
    assert.equal(store.consumeRecoveryCode(userId, firstRecoveryHash), true);
    assert.equal(store.consumeRecoveryCode(userId, secondRecoveryHash), false);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("MFA store refuses malformed recovery hashes", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-mfa-invalid-"));
  const store = new SQLiteMfaStore(path.join(directory, "mfa.sqlite"));
  try {
    store.savePending("user-2", encryptTotpSecret(generateTotpSecret(), "33".repeat(32)));
    assert.throws(() => store.activate("user-2", ["plaintext"]));
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
