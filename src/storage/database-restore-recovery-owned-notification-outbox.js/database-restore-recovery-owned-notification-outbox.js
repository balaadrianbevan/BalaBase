/*
 * BALABASE OWNED NOTIFICATION OUTBOX
 * Version: 1.0.0
 *
 * Requires active worker ownership for outbox operations.
 *
 * The delegated outbox should be a coordinated outbox
 * with its own mutation lock.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryOwnedNotificationOutbox {
  constructor(options = {}) {
    const {
      outbox,
      coordinator
    } = options;

    if (
      !outbox ||
      typeof outbox.list !== "function" ||
      typeof outbox.claim !== "function" ||
      typeof outbox.markSent !== "function" ||
      typeof outbox.markFailed !== "function"
    ) {
      throw new TypeError("A compatible outbox is required");
    }

    if (
      !coordinator ||
      typeof coordinator.assertOwnership !== "function"
    ) {
      throw new TypeError("A worker coordinator is required");
    }

    this.outbox = outbox;
    this.coordinator = coordinator;
  }

  verifyOwnership() {
    return this.coordinator.assertOwnership();
  }

  list(options) {
    this.verifyOwnership();
    return this.outbox.list(options);
  }

  claim(id) {
    this.verifyOwnership();
    return this.outbox.claim(id);
  }

  markSent(id) {
    this.verifyOwnership();
    return this.outbox.markSent(id);
  }

  markFailed(id, error) {
    this.verifyOwnership();
    return this.outbox.markFailed(id, error);
  }

  getById(id) {
    this.verifyOwnership();

    if (typeof this.outbox.getById !== "function") {
      throw new Error("Underlying outbox does not support getById");
    }

    return this.outbox.getById(id);
  }

  getState() {
    this.verifyOwnership();

    if (typeof this.outbox.getState !== "function") {
      throw new Error("Underlying outbox does not support getState");
    }

    return this.outbox.getState();
  }
}
