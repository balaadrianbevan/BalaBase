
/*
 * BALABASE AUTHENTICATION SYSTEM
 * Module: Independent Authentication Integration
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 * Storage: Independent SQLite databases
 */

import { SQLiteUserStore } from "./sqlite-user-store.js";
import { SQLiteSessionStore } from "./sqlite-session-store.js";

import { BalaBaseSessionManager } from "./session-manager.js";
import { BalaBaseRegistrationService } from "./registration-service.js";
import { BalaBaseLoginService } from "./login-service.js";
import { BalaBaseLogoutService } from "./logout-service.js";

export class BalaBaseAuthenticationSystem {
  constructor(options = {}) {
    const userDatabase =
      options.userDatabase || "./data/balabase-users.sqlite";

    const sessionDatabase =
      options.sessionDatabase || "./data/balabase-sessions.sqlite";

    this.userStore = null;
    this.sessionStore = null;
    this.sessionManager = null;

    try {
      this.userStore = new SQLiteUserStore(userDatabase);

      this.sessionStore =
        new SQLiteSessionStore(sessionDatabase);

      this.sessionManager =
        new BalaBaseSessionManager(this.sessionStore);

      this.registration =
        new BalaBaseRegistrationService(this.userStore);

      this.login =
        new BalaBaseLoginService(
          this.userStore,
          this.sessionManager
        );

      this.logout =
        new BalaBaseLogoutService(this.sessionManager);

    } catch (error) {
      this.close();
      throw error;
    }
  }

  async checkConnection() {
    const usersConnected =
      this.userStore.checkConnection();

    const sessionsConnected =
      await this.sessionStore.checkConnection();

    return {
      success: usersConnected && sessionsConnected,
      users: usersConnected,
      sessions: sessionsConnected
    };
  }

  close() {
    if (this.sessionStore) {
      try {
        this.sessionStore.close();
      } catch {
        // Ignore an already-closed database.
      }
      this.sessionStore = null;
    }

    if (this.userStore) {
      try {
        this.userStore.close();
      } catch {
        // Ignore an already-closed database.
      }
      this.userStore = null;
    }
  }
}
