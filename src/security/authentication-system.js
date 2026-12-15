
/*
 * BALABASE AUTHENTICATION SYSTEM
 * Module: Independent Authentication and Project Integration
 * Version: 1.1.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 * Storage: Independent SQLite databases
 */

import { SQLiteUserStore } from "./sqlite-user-store.js";
import { SQLiteSessionStore } from "./sqlite-session-store.js";
import { SQLiteProjectStore } from "./sqlite-project-store.js";

import { BalaBaseSessionManager } from "./session-manager.js";
import { BalaBaseRegistrationService } from "./registration-service.js";
import { BalaBaseLoginService } from "./login-service.js";
import { BalaBaseLogoutService } from "./logout-service.js";

import {
  BalaBaseProjectAuthorization
} from "./project-authorization.js";

export class BalaBaseAuthenticationSystem {
  constructor(options = {}) {
    const userDatabase =
      options.userDatabase || "./data/balabase-users.sqlite";

    const sessionDatabase =
      options.sessionDatabase || "./data/balabase-sessions.sqlite";

    const projectDatabase =
      options.projectDatabase || "./data/balabase-projects.sqlite";

    this.userStore = null;
    this.sessionStore = null;
    this.projectStore = null;

    this.sessionManager = null;
    this.projectAuthorization = null;

    this.registration = null;
    this.login = null;
    this.logout = null;

    try {
      // Independent user storage.
      this.userStore = new SQLiteUserStore(
        userDatabase
      );

      // Independent session storage.
      this.sessionStore = new SQLiteSessionStore(
        sessionDatabase
      );

      // Independent project ownership and membership storage.
      this.projectStore = new SQLiteProjectStore(
        projectDatabase
      );

      // Session management.
      this.sessionManager =
        new BalaBaseSessionManager(
          this.sessionStore
        );

      // Registration service.
      this.registration =
        new BalaBaseRegistrationService(
          this.userStore
        );

      // Login service.
      this.login =
        new BalaBaseLoginService(
          this.userStore,
          this.sessionManager
        );

      // Logout service.
      this.logout =
        new BalaBaseLogoutService(
          this.sessionManager
        );

      // Trusted project authorization service.
      this.projectAuthorization =
        new BalaBaseProjectAuthorization(
          this.projectStore
        );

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

    const projectsConnected =
      this.projectStore.checkConnection();

    return {
      success:
        usersConnected === true &&
        sessionsConnected === true &&
        projectsConnected.success === true,

      users: usersConnected,
      sessions: sessionsConnected,
      projects: projectsConnected
    };
  }

  async authorizeProjectAccess(options = {}) {
    if (!this.projectAuthorization) {
      throw new Error(
        "Project authorization is unavailable."
      );
    }

    return this.projectAuthorization.requireAccess(
      options
    );
  }

  close() {
    if (this.projectStore) {
      try {
        this.projectStore.close();
      } catch {
        // Ignore an already-closed database.
      }

      this.projectStore = null;
    }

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

    this.projectAuthorization = null;
    this.sessionManager = null;
    this.registration = null;
    this.login = null;
    this.logout = null;
  }
}
