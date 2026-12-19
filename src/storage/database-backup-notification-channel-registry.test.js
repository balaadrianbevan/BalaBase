
/*
 * BALABASE BACKUP NOTIFICATION CHANNEL REGISTRY TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";

import {
  DatabaseBackupNotificationChannelRegistry
} from "./database-backup-notification-channel-registry.js";

const registry =
  new DatabaseBackupNotificationChannelRegistry();

const emailChannel = {
  async send() {
    return "email-delivered";
  }
};

const smsChannel = {
  async send() {
    return "sms-delivered";
  }
};

assert.equal(registry.size, 0);
assert.deepEqual(registry.list(), []);

assert.equal(
  registry.register("email", emailChannel),
  emailChannel
);

assert.equal(
  registry.register("sms", smsChannel),
  smsChannel
);

assert.equal(registry.size, 2);
assert.equal(registry.has("email"), true);
assert.equal(registry.has("sms"), true);
assert.equal(registry.has("unknown"), false);

assert.equal(
  registry.get("email"),
  emailChannel
);

assert.equal(
  registry.get("sms"),
  smsChannel
);

assert.equal(registry.get("unknown"), null);

assert.deepEqual(
  registry.list(),
  ["email", "sms"]
);

assert.throws(
  () => registry.register("email", smsChannel),
  /already registered/
);

const replacementChannel = {
  async send() {
    return "replacement-delivered";
  }
};

assert.equal(
  registry.register(
    "email",
    replacementChannel,
    { replace: true }
  ),
  replacementChannel
);

assert.equal(
  registry.get("email"),
  replacementChannel
);

assert.equal(registry.size, 2);

assert.throws(
  () => registry.register(
    "email",
    smsChannel,
    { replace: "yes" }
  ),
  /replace must be a boolean/
);

assert.throws(
  () => registry.register("invalid name", smsChannel),
  /Channel name/
);

assert.throws(
  () => registry.get("Invalid"),
  /Channel name/
);

assert.equal(registry.remove("sms"), true);
assert.equal(registry.remove("sms"), false);
assert.equal(registry.has("sms"), false);
assert.equal(registry.get("sms"), null);

assert.deepEqual(
  registry.list(),
  ["email"]
);

assert.equal(registry.size, 1);

assert.equal(registry.remove("email"), true);
assert.equal(registry.size, 0);

console.log(
  "PASS: notification channel registry tests"
);
