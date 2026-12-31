import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLitePhoneVerificationStore, BalaBasePhoneVerificationService } from "./phone-verification.js";

const dir = mkdtempSync(path.join(tmpdir(), "balabase-phone-otp-"));
const store = new SQLitePhoneVerificationStore(path.join(dir, "phone.sqlite"));
let now = 1_800_000_000_000;
const user = { id: "user-1", phoneNumber: "+256700000000", status: "active", phoneVerified: false };
const sent = [];
const userStore = {
  async getUserByPhone(phone) { return phone === user.phoneNumber ? user : null; },
  async getUserById(id) { return id === user.id ? user : null; },
  verifyPhoneNumber(id) { assert.equal(id, user.id); user.phoneVerified = true; return user; }
};
const verificationSecret = "test-only-phone-verification-secret-32-bytes-minimum";
const delivery = { async sendPhoneVerification(value) { sent.push(value); } };
assert.throws(
  () => new BalaBasePhoneVerificationService({ userStore, store, delivery }),
  /at least 32 bytes/
);
const service = new BalaBasePhoneVerificationService({
  userStore, store, delivery, verificationSecret, now: () => now
});
assert.equal(service.hash("123456"), service.hash("123456"));
assert.notEqual(service.hash("123456"), createHash("sha256").update("123456").digest("hex"));
try {
  assert.equal(service.normalizePhoneNumber(" +256 700 000 000 "), "+256700000000");
  await service.requestVerification("+256700000000");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].code.length, 6);
  await assert.rejects(() => service.requestVerification(user.phoneNumber), { code: "PHONE_VERIFICATION_RATE_LIMITED" });
  assert.equal(Object.hasOwn(await service.requestVerification("+256700000001"), "code"), false);
  assert.throws(() => store.create({ userId: "user-1", codeHash: "x", now, expiresAt: now + 1 }));
  assert.throws(() => service.normalizePhoneNumber("bad"), { code: "INVALID_PHONE_NUMBER" });
  await assert.rejects(() => service.verifyPhoneNumber(user.phoneNumber, "000000"), { code: "INVALID_OR_EXPIRED_PHONE_VERIFICATION" });
  now += 60_001;
  await service.requestVerification(user.phoneNumber);
  await assert.rejects(() => service.verifyPhoneNumber(user.phoneNumber, "111111"), { code: "INVALID_OR_EXPIRED_PHONE_VERIFICATION" });
  const good = sent.at(-1).code;
  const result = await service.verifyPhoneNumber(user.phoneNumber, good);
  assert.equal(result.success, true);
  assert.equal(user.phoneVerified, true);
  await assert.rejects(() => service.verifyPhoneNumber(user.phoneNumber, good), { code: "INVALID_OR_EXPIRED_PHONE_VERIFICATION" });
  user.phoneVerified = false;
  now += 60_001;
  await service.requestVerification(user.phoneNumber);
  const lockedCode = sent.at(-1).code;
  const wrongCode = lockedCode === "000000" ? "000001" : "000000";
  for (let attempt = 0; attempt < 5; attempt++) {
    await assert.rejects(() => service.verifyPhoneNumber(user.phoneNumber, wrongCode), { code: "INVALID_OR_EXPIRED_PHONE_VERIFICATION" });
  }
  await assert.rejects(() => service.verifyPhoneNumber(user.phoneNumber, lockedCode), { code: "INVALID_OR_EXPIRED_PHONE_VERIFICATION" });
  assert.equal(store.checkConnection(), true);
  console.log("PHONE VERIFICATION TESTS: passed");
} finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
