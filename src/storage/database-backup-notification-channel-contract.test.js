
/*
 * BALABASE BACKUP NOTIFICATION CHANNEL CONTRACT TESTS
 * Version: 1.0.0
 */

import assert from "node:assert/strict";

import {
  validateDatabaseBackupNotificationChannelName,
  validateDatabaseBackupNotificationChannel,
  validateDatabaseBackupNotificationChannelEntry
} from "./database-backup-notification-channel-contract.js";

const channel = {
  async send() {
    return true;
  }
};

assert.equal(
  validateDatabaseBackupNotificationChannelName("email"),
  "email"
);

assert.equal(
  validateDatabaseBackupNotificationChannelName("sms-provider-1"),
  "sms-provider-1"
);

assert.equal(
  validateDatabaseBackupNotificationChannel(channel),
  channel
);

assert.deepEqual(
  validateDatabaseBackupNotificationChannelEntry(
    "email",
    channel
  ),
  {
    name: "email",
    channel
  }
);

assert.throws(
  () => validateDatabaseBackupNotificationChannelName(""),
  /Channel name/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannelName("Email"),
  /Channel name/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannelName("email provider"),
  /Channel name/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannelName("-email"),
  /Channel name/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannelName("a".repeat(65)),
  /Channel name/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannel(null),
  /channel object/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannel([]),
  /channel object/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannel({}),
  /send/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannel({
    send: "not-a-function"
  }),
  /send/
);

assert.throws(
  () => validateDatabaseBackupNotificationChannelEntry(
    "Invalid Name",
    channel
  ),
  /Channel name/
);

console.log(
  "PASS: notification channel contract tests"
);
