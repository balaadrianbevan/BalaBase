
/*
 * BALABASE SESSION STORAGE INTERFACE
 * Module: Session Persistence Contract
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Defines the storage contract used by the
 * independent BalaBase authentication engine.
 */

export class SessionStore {
  constructor() {
    if (new.target === SessionStore) {
      throw new TypeError(
        "SessionStore is an abstract interface."
      );
    }
  }

  /**
   * Save a session using its hashed token as the key.
   */
  async create(tokenHash, session) {
    throw new Error("create() must be implemented.");
  }

  /**
   * Retrieve a session by its hashed token.
   */
  async get(tokenHash) {
    throw new Error("get() must be implemented.");
  }

  /**
   * Delete one session.
   */
  async delete(tokenHash) {
    throw new Error("delete() must be implemented.");
  }

  /**
   * Delete every session belonging to a user.
   */
  async deleteAllForUser(userId) {
    throw new Error(
      "deleteAllForUser() must be implemented."
    );
  }

  /**
   * Check whether the storage provider is available.
   */
  async checkConnection() {
    throw new Error(
      "checkConnection() must be implemented."
    );
  }
}

export const SESSION_STORE_VERSION = "1.0.0";
