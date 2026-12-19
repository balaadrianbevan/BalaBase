
/*
 * BALABASE BACKUP NOTIFICATION CHANNEL REGISTRY
 * Version: 1.0.0
 *
 * Manages validated and replaceable notification channels.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  validateDatabaseBackupNotificationChannelEntry,
  validateDatabaseBackupNotificationChannelName
} from "./database-backup-notification-channel-contract.js";

export class DatabaseBackupNotificationChannelRegistry {
  #channels;

  constructor() {
    this.#channels = new Map();
  }

  register(name, channel, options = {}) {
    const entry =
      validateDatabaseBackupNotificationChannelEntry(
        name,
        channel
      );

    if (
      !options ||
      typeof options !== "object" ||
      Array.isArray(options)
    ) {
      throw new TypeError(
        "Registry options must be an object."
      );
    }

    if (
      options.replace !== undefined &&
      typeof options.replace !== "boolean"
    ) {
      throw new TypeError(
        "replace must be a boolean."
      );
    }

    const exists = this.#channels.has(entry.name);

    if (exists && options.replace !== true) {
      throw new Error(
        `Notification channel already registered: ${entry.name}`
      );
    }

    this.#channels.set(entry.name, entry.channel);

    return entry.channel;
  }

  get(name) {
    validateDatabaseBackupNotificationChannelName(name);

    return this.#channels.get(name) ?? null;
  }

  has(name) {
    validateDatabaseBackupNotificationChannelName(name);

    return this.#channels.has(name);
  }

  remove(name) {
    validateDatabaseBackupNotificationChannelName(name);

    return this.#channels.delete(name);
  }

  list() {
    return [...this.#channels.keys()].sort();
  }

  get size() {
    return this.#channels.size;
  }
}
