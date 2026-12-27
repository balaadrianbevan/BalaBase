
/*
 * BALABASE BACKUP NOTIFICATION CHANNEL CONTRACT
 * Version: 1.0.0
 *
 * Validates notification channel names and implementations.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

const CHANNEL_NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

export function validateDatabaseBackupNotificationChannelName(name) {
  if (
    typeof name !== "string" ||
    !CHANNEL_NAME_PATTERN.test(name)
  ) {
    throw new TypeError(
      "Channel name must start with a lowercase letter and contain only lowercase letters, numbers or hyphens."
    );
  }

  return name;
}

export function validateDatabaseBackupNotificationChannel(channel) {
  if (
    !channel ||
    typeof channel !== "object" ||
    Array.isArray(channel)
  ) {
    throw new TypeError(
      "A notification channel object is required."
    );
  }

  if (typeof channel.send !== "function") {
    throw new TypeError(
      "A notification channel must provide a send() function."
    );
  }

  return channel;
}

export function validateDatabaseBackupNotificationChannelEntry(
  name,
  channel
) {
  return {
    name: validateDatabaseBackupNotificationChannelName(name),
    channel: validateDatabaseBackupNotificationChannel(channel)
  };
}
