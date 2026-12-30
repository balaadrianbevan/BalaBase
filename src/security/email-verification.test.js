import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteEmailVerificationStore } from "./email-verification-store.js";
import { BalaBaseEmailVerificationManager } from "./email-verification-manager.js";
import { BalaBaseEmailVerificationService } from "./email-verification-service.js";
let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (error) { failed++; console.error(`FAIL: ${name}`, error); } }
const dir = mkdtempSync(path.join(tmpdir(), "balabase-email-verification-"));
const store = new SQLiteEmailVerificationStore(path.join(dir, "verification.sqlite"));
let now = 1_800_000_000_000;
const manager = new BalaBaseEmailVerificationManager(store, { now: () => now });
const users = new Map([["user-1", { id: "user-1", email: "person@example.test", status: "active", emailVerifiedAt: null }]]);
const sent = [];
const userStore = {
  async getUserByEmail(email) { return [...users.values()].find(user => user.email === email) ?? null; },
  async getUserById(id) { return users.get(id) ?? null; },
  async verifyEmail(id) { const user = users.get(id); if (!user) throw new Error("missing user"); user.emailVerifiedAt = now; return user; }
};
const delivery = { async sendEmailVerification(message) { sent.push(message); } };
const service = new BalaBaseEmailVerificationService({ userStore, verificationManager: manager, delivery });
try {
  await test("Reject construction without a delivery adapter", async () => assert.throws(() => new BalaBaseEmailVerificationService({ userStore, verificationManager: manager }), /delivery service/));
  await test("Normalize valid email addresses", async () => assert.equal(service.normalizeEmail(" PERSON@EXAMPLE.TEST "), "person@example.test"));
  await test("Reject malformed email addresses", async () => {
    for (const value of ["bad-address", "person @example.test", "person@example .test", "person@@example.test"]) {
      assert.throws(() => service.normalizeEmail(value), { code: "INVALID_EMAIL" });
    }
  });
  await test("Issue opaque challenge without exposing it publicly", async () => { const r = await service.requestVerification(" PERSON@EXAMPLE.TEST "); assert.equal(r.success, true); assert.equal(Object.hasOwn(r, "token"), false); assert.equal(sent.length, 1); assert.equal(sent[0].email, "person@example.test"); assert.equal(sent[0].token.length, 43); });
  await test("Persist only the token hash", async () => { const hash = manager.hashToken(sent[0].token); const row = store.db.prepare("SELECT token_hash FROM email_verification_tokens WHERE token_hash = ?").get(hash); assert.equal(row.token_hash, hash); assert.notEqual(row.token_hash, sent[0].token); });
  await test("Verify the account once", async () => { assert.deepEqual(await service.verifyEmail(sent[0].token), { success: true, alreadyVerified: false, userId: "user-1" }); assert.equal(users.get("user-1").emailVerifiedAt, now); });
  await test("Reject replay of consumed token", async () => assert.rejects(() => service.verifyEmail(sent[0].token), { code: "INVALID_OR_EXPIRED_VERIFICATION" }));
  await test("Return generic response for unknown accounts", async () => { const r = await service.requestVerification("missing@example.test"); assert.deepEqual(r, { success: true, message: "If an eligible account exists, verification instructions will be sent." }); assert.equal(sent.length, 1); });
  await test("Do not issue challenges for disabled accounts", async () => { users.set("disabled", { id: "disabled", email: "disabled@example.test", status: "disabled", emailVerifiedAt: null }); await service.requestVerification("disabled@example.test"); assert.equal(sent.length, 1); });
  await test("Expire challenges and reject their use", async () => { users.get("user-1").emailVerifiedAt = null; await service.requestVerification("person@example.test"); const token = sent.at(-1).token; now += 24 * 60 * 60 * 1000 + 1; await assert.rejects(() => service.verifyEmail(token), { code: "INVALID_OR_EXPIRED_VERIFICATION" }); });
  await test("Replace previous outstanding challenges", async () => { const first = await manager.createVerificationToken("user-1"); const second = await manager.createVerificationToken("user-1"); await assert.rejects(() => manager.consumeVerificationToken(first.token), { code: "INVALID_OR_EXPIRED_VERIFICATION" }); assert.equal((await manager.consumeVerificationToken(second.token)).userId, "user-1"); });
  await test("Reject invalid user IDs", async () => assert.rejects(() => manager.createVerificationToken(" "), { code: "INVALID_USER_ID" }));
  await test("Database health check succeeds", async () => assert.equal(store.checkConnection(), true));
} finally { store.close(); rmSync(dir, { recursive: true, force: true }); console.log(`\\nEMAIL VERIFICATION TESTS: ${passed} passed, ${failed} failed`); if (failed) process.exitCode = 1; }
