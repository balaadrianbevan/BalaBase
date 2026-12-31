
/*
 * BALABASE AUTHENTICATION SYSTEM
 * Module: Independent Authentication and Trusted Session Integration
 * Version: 1.3.0
 * Updated: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22.13+
 * Storage: Independent SQLite databases
 *
 * SECURITY:
 * - Raw session manager remains private.
 * - Protected APIs receive trusted session validation.
 * - Invalid and revoked sessions are rejected.
 * - Public session interface cannot create or revoke sessions.
 */

import { SQLiteUserStore } from "./sqlite-user-store.js";
import { PostgreSQLUserStore } from "./postgresql-user-store.js";
import { SQLiteSessionStore } from "./sqlite-session-store.js";
import { PostgreSQLSessionStore } from "./postgresql-session-store.js";
import { SQLiteProjectStore } from "./sqlite-project-store.js";
import { SQLiteApiKeyStore } from "./api-key-store.js";
import { BalaBaseApiKeyService } from "./api-key-service.js";
import { BalaBaseSessionManager } from "./session-manager.js";
import { BalaBaseRegistrationService } from "./registration-service.js";
import { BalaBaseLoginService } from "./login-service.js";
import { BalaBaseLogoutService } from "./logout-service.js";
import { SQLiteEmailVerificationStore } from "./email-verification-store.js";
import { BalaBaseEmailVerificationManager } from "./email-verification-manager.js";
import { BalaBaseEmailVerificationService } from "./email-verification-service.js";
import { SQLitePhoneVerificationStore, BalaBasePhoneVerificationService } from "./phone-verification.js";
import { SQLiteMfaStore } from "./mfa-store.js";
import { BalaBaseMfaService } from "./mfa-service.js";
import { SQLiteRefreshTokenStore } from "./refresh-token-store.js";
import { BalaBaseRefreshTokenService } from "./refresh-token-service.js";
import { SQLiteSecurityAuditStore } from "./security-audit-store.js";
import { BalaBaseSecurityAuditAnchor } from "./security-audit-anchor.js";
import { BalaBaseSecurityNotificationService } from "./security-notification-service.js";
import { BalaBaseCredentialManagementService } from "./credential-management-service.js";
import { BalaBaseAccountLifecycleService } from "./account-lifecycle-service.js";
import { SQLitePasswordResetStore } from "./password-reset-store.js";
import { BalaBasePasswordResetManager } from "./password-reset-manager.js";
import { BalaBasePasswordResetService } from "./password-reset-service.js";

import {
  BalaBaseProjectAuthorization
} from "./project-authorization.js";

import {
  BalaBaseSecurityContext,
  SecurityContextError,
  getTrustedUserId
} from "./security-context.js";

const INVALID_SESSION_CODES = new Set([
  "INVALID_SESSION_TOKEN",
  "INVALID_SESSION",
  "SESSION_EXPIRED",
  "INVALID_SESSION_IDENTITY"
]);

function createTrustedSessionInterfaces(rawSessionManager, userStore) {
  const securityContext =
    new BalaBaseSecurityContext(rawSessionManager);

  const authenticateActiveSession = async token => {
    const context = await securityContext.authenticateSession(token);
    const userId = getTrustedUserId(context);
    if (!userId) {
      throw new SecurityContextError(
        "Invalid or expired session.",
        "INVALID_SESSION",
        401
      );
    }

    let user;
    try {
      user = await userStore.getUserById(userId);
    } catch {
      throw new SecurityContextError(
        "Account status could not be verified.",
        "USER_STATUS_UNAVAILABLE",
        503
      );
    }

    if (!user || user.status !== "active") {
      throw new SecurityContextError(
        "Invalid or expired session.",
        "INVALID_SESSION",
        401
      );
    }
    return context;
  };

  const securityContextAuthenticator = Object.freeze({
    async authenticateSession(token) {
      return authenticateActiveSession(token);
    }
  });

  const sessionManager = Object.freeze({
    async validateSession(token) {
      try {
        const context = await authenticateActiveSession(token);
        const userId = getTrustedUserId(context);
        if (!userId) return null;
        return Object.freeze({ userId });
      } catch (error) {
        if (INVALID_SESSION_CODES.has(error.code)) return null;
        throw error;
      }
    }
  });

  const sessionAdministration = Object.freeze({
    async listSessionsForUser(userId) {
      return rawSessionManager.listSessionsForUser(userId);
    },
    async revokeSessionById(userId, sessionId) {
      return rawSessionManager.revokeSessionById(userId, sessionId);
    },
    async revokeAllSessionsForUser(userId) {
      return rawSessionManager.revokeAllSessions(userId);
    }
  });

  return Object.freeze({
    securityContextAuthenticator,
    sessionManager,
    sessionAdministration
  });
}

export class BalaBaseAuthenticationSystem {
  constructor(options = {}) {
    const userDatabase =
      options.userDatabase ||
      "./data/balabase-users.sqlite";

    const sessionDatabase =
      options.sessionDatabase ||
      "./data/balabase-sessions.sqlite";

    const projectDatabase =
      options.projectDatabase ||
      "./data/balabase-projects.sqlite";

    this.userStore = null;
    this.sessionStore = null;
    this.projectStore = null;
    this.apiKeyStore = null;
    this.apiKeys = null;

    this.sessionManager = null;
    this.sessionAdministration = null;
    this.securityContextAuthenticator = null;
    this.projectAuthorization = null;

    this.registration = null;
    this.login = null;
    this.logout = null;
    this.emailVerificationStore = null;
    this.emailVerification = null;
    this.phoneVerificationStore = null;
    this.phoneVerification = null;
    this.mfaStore = null;
    this.mfa = null;
    this.refreshTokenStore = null;
    this.refreshTokens = null;
    this.securityAudit = null;
    this.securityAuditAnchor = null;
    this.accountLifecycle = null;
    this.securityNotifications = null;
    this.passwordResetStore = null;
    this.passwordResetManager = null;
    this.passwordReset = null;
    this.credentialManagement = null;
    this.renewSessionFromRefresh = null;

    try {
      // Independent user storage.
      const postgresPool = options.postgresPool || null;
      this.userStore = postgresPool
        ? new PostgreSQLUserStore(postgresPool)
        : new SQLiteUserStore(userDatabase);

      // Session persistence uses the same durable PostgreSQL database
      // when configured; SQLite remains the local development adapter.
      this.sessionStore = postgresPool
        ? new PostgreSQLSessionStore(postgresPool, this.userStore.ready)
        : new SQLiteSessionStore(sessionDatabase);
      this.ready = Promise.all([
        this.userStore.ready || Promise.resolve(),
        this.sessionStore.ready || Promise.resolve()
      ]);

      // Independent project ownership and membership.
      this.projectStore = new SQLiteProjectStore(
        projectDatabase
      );

      // Private raw session manager.
      const rawSessionManager =
        new BalaBaseSessionManager(
          this.sessionStore
        );

      // Public validation interface backed by
      // the trusted security context.
      const trustedSessionInterfaces =
        createTrustedSessionInterfaces(rawSessionManager, this.userStore);

      this.sessionManager =
        trustedSessionInterfaces.sessionManager;
      this.sessionAdministration =
        trustedSessionInterfaces.sessionAdministration;
      this.renewSessionFromRefresh = async (refreshToken, metadata = {}) => {
        const rotated = this.refreshTokens.rotate(refreshToken);
        let session;
        try {
          // Keep every operation after rotation inside the compensation
          // boundary. In particular, a user-store outage must not leave the
          // newly rotated, never-delivered refresh credential usable.
          const user = await this.userStore.getUserById(rotated.userId);
          if (!user || user.status !== "active") {
            await this.refreshTokens.revokeAllForUser(rotated.userId);
            await this.sessionAdministration.revokeAllSessionsForUser(rotated.userId);
            const error = new Error("The refresh token is invalid or expired.");
            error.code = "INVALID_REFRESH_TOKEN";
            throw error;
          }

          // Revoke the prior access session before creating its replacement.
          // If any later step fails, revoke the newly rotated refresh token so
          // an unreturned credential cannot remain usable.
          if (rotated.sessionId) {
            await rawSessionManager.revokeSessionById(rotated.userId, rotated.sessionId);
          }
          session = await rawSessionManager.createSession(rotated.userId, {
            ...metadata,
            sessionId: rotated.sessionId || undefined
          });
          const bound = await this.refreshTokens.bindToSession(
            rotated.token,
            rotated.userId,
            session.sessionId
          );
          if (!bound) throw new Error("Refresh-token session binding failed.");
        } catch (error) {
          if (session?.token) {
            try { await rawSessionManager.revokeSession(session.token); } catch {}
          }
          try { await this.refreshTokens.revoke(rotated.token); } catch {}
          throw error;
        }
        return { userId: rotated.userId, refreshToken: rotated.token, session };
      };

      this.securityContextAuthenticator =
        trustedSessionInterfaces.securityContextAuthenticator;

      // MFA is enabled only when the host explicitly supplies
      // a 32-byte encryption key. No key is generated implicitly.
      if (options.mfaEncryptionKey) {
        this.mfaStore = new SQLiteMfaStore(
          options.mfaDatabase || "./data/balabase-mfa.sqlite"
        );
        this.mfa = new BalaBaseMfaService({
          store: this.mfaStore,
          encryptionKey: options.mfaEncryptionKey,
          issuer: options.mfaIssuer || "BalaBase"
        });
      }

      this.refreshTokenStore = new SQLiteRefreshTokenStore(
        options.refreshTokenDatabase || "./data/balabase-refresh-tokens.sqlite"
      );
      this.refreshTokens = new BalaBaseRefreshTokenService({
        store: this.refreshTokenStore
      });

      // Prepare reset-token invalidation before constructing password-change
      // management so every credential change can invalidate outstanding
      // recovery challenges whenever reset delivery is enabled.
      if (options.passwordResetDelivery) {
        this.passwordResetStore = new SQLitePasswordResetStore(
          options.passwordResetDatabase || "./data/balabase-password-resets.sqlite"
        );
        this.passwordResetManager = new BalaBasePasswordResetManager(this.passwordResetStore);
      }

      this.credentialManagement = new BalaBaseCredentialManagementService({
        userStore: this.userStore,
        sessionManager: rawSessionManager,
        refreshTokenManager: this.refreshTokens,
        resetManager: this.passwordResetManager,
        mfaService: this.mfa
      });

      this.securityAudit = new SQLiteSecurityAuditStore(
        options.securityAuditDatabase || "./data/balabase-security-audit.sqlite"
      );

      this.accountLifecycle = new BalaBaseAccountLifecycleService({
        userStore: this.userStore,
        refreshTokenManager: this.refreshTokens,
        sessionAdministration: this.sessionAdministration,
        resetManager: this.passwordResetManager,
        securityAudit: this.securityAudit
      });

      // External anchoring is opt-in and requires a host-owned immutable
      // provider. Local SQLite is never represented as an external anchor.
      if (options.securityAuditAnchorStore) {
        this.securityAuditAnchor = new BalaBaseSecurityAuditAnchor({
          auditStore: this.securityAudit,
          anchorStore: options.securityAuditAnchorStore
        });
      }

      if (options.securityNotificationDelivery) {
        this.securityNotifications = new BalaBaseSecurityNotificationService({
          userStore: this.userStore,
          delivery: options.securityNotificationDelivery
        });
      }

      // Registration service.
      this.registration =
        new BalaBaseRegistrationService(
          this.userStore
        );

      // Login service uses the private manager
      // to create sessions after successful login.
      this.login =
        new BalaBaseLoginService(
          this.userStore,
          rawSessionManager,
          {
            requireVerifiedEmail:
              options.requireVerifiedEmail === true,
            requireVerifiedPhone:
              options.requireVerifiedPhone === true,
            mfaService: this.mfa
          }
        );

      // Logout service uses the private manager
      // to revoke sessions.
      this.logout =
        new BalaBaseLogoutService(
          rawSessionManager
        );

      // Password recovery is enabled only with an explicitly
      // supplied trusted email-delivery adapter.
      if (options.passwordResetDelivery) {
        this.passwordReset = new BalaBasePasswordResetService({
          userStore: this.userStore,
          resetManager: this.passwordResetManager,
          sessionManager: rawSessionManager,
          refreshTokenManager: this.refreshTokens,
          delivery: options.passwordResetDelivery
        });
      }

      // Email verification is enabled only when a trusted
      // delivery adapter is explicitly supplied by the host.
      if (options.emailVerificationDelivery) {
        this.emailVerificationStore =
          new SQLiteEmailVerificationStore(
            options.emailVerificationDatabase ||
            "./data/balabase-email-verification.sqlite"
          );

        const verificationManager =
          new BalaBaseEmailVerificationManager(
            this.emailVerificationStore
          );

        this.emailVerification =
          new BalaBaseEmailVerificationService({
            userStore: this.userStore,
            verificationManager,
            delivery: options.emailVerificationDelivery
          });
      }

      // Phone ownership verification is enabled only with a trusted host adapter.
      if (options.phoneVerificationDelivery) {
        this.phoneVerificationStore = new SQLitePhoneVerificationStore(
          options.phoneVerificationDatabase || "./data/balabase-phone-verification.sqlite"
        );
        this.phoneVerification = new BalaBasePhoneVerificationService({
          userStore: this.userStore,
          store: this.phoneVerificationStore,
          delivery: options.phoneVerificationDelivery,
          verificationSecret: options.phoneVerificationSecret
        });
      }

      // Project authorization service.
      this.projectAuthorization =
        new BalaBaseProjectAuthorization(
          this.projectStore
        );

      // API keys share the project database so project deletion cascades.
      this.apiKeyStore = new SQLiteApiKeyStore(projectDatabase);
      this.apiKeys = new BalaBaseApiKeyService({
        store: this.apiKeyStore,
        projectAuthorization: this.projectAuthorization
      });

    } catch (error) {
      this.close();
      throw error;
    }
  }

  async checkConnection() {
    const usersConnected =
      await this.userStore.checkConnection();

    const sessionsConnected =
      await this.sessionStore.checkConnection();

    const projectsConnected =
      this.projectStore.checkConnection();
    const apiKeysConnected = this.apiKeyStore
      ? this.apiKeyStore.checkConnection()
      : false;

    const emailVerificationConnected =
      this.emailVerificationStore
        ? this.emailVerificationStore.checkConnection()
        : null;
    const phoneVerificationConnected = this.phoneVerificationStore
      ? this.phoneVerificationStore.checkConnection()
      : null;
    const mfaConnected = this.mfaStore ? this.mfaStore.checkConnection() : null;
    const refreshTokensConnected = this.refreshTokenStore
      ? this.refreshTokenStore.checkConnection()
      : false;
    const securityAuditConnected = this.securityAudit
      ? this.securityAudit.checkConnection()
      : false;


    return {
      success:
        usersConnected === true &&
        sessionsConnected === true &&
        projectsConnected.success === true &&
        apiKeysConnected === true &&
        (emailVerificationConnected === null || emailVerificationConnected === true) &&
        (phoneVerificationConnected === null || phoneVerificationConnected === true) &&
        (mfaConnected === null || mfaConnected === true) &&
        refreshTokensConnected === true &&
        securityAuditConnected === true,

      users: usersConnected,
      sessions: sessionsConnected,
      projects: projectsConnected,
      apiKeys: apiKeysConnected,
      emailVerification: emailVerificationConnected,
      phoneVerification: phoneVerificationConnected,
      mfa: mfaConnected,
      refreshTokens: refreshTokensConnected,
      securityAudit: securityAuditConnected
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
    if (this.apiKeyStore) {
      try { this.apiKeyStore.close(); } catch {}
      this.apiKeyStore = null;
    }
    this.apiKeys = null;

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

    if (this.mfaStore) {
      try { this.mfaStore.close(); } catch {}
      this.mfaStore = null;
    }
    if (this.refreshTokenStore) {
      try { this.refreshTokenStore.close(); } catch {}
      this.refreshTokenStore = null;
    }
    if (this.securityAudit) {
      try { this.securityAudit.close(); } catch {}
      this.securityAudit = null;
    }
    if (this.passwordResetStore) {
      try { this.passwordResetStore.close(); } catch {}
      this.passwordResetStore = null;
    }
    this.passwordResetManager = null;

    if (this.phoneVerificationStore) {
      try { this.phoneVerificationStore.close(); } catch {}
      this.phoneVerificationStore = null;
    }

    if (this.emailVerificationStore) {
      try {
        this.emailVerificationStore.close();
      } catch {
        // Ignore an already-closed database.
      }
      this.emailVerificationStore = null;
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
    this.accountLifecycle = null;
    this.sessionManager = null;
    this.sessionAdministration = null;
    this.renewSessionFromRefresh = null;
    this.securityContextAuthenticator = null;
    this.registration = null;
    this.login = null;
    this.logout = null;
    this.emailVerification = null;
    this.phoneVerification = null;
    this.passwordReset = null;
    this.securityNotifications = null;
    this.credentialManagement = null;
    this.mfa = null;
    this.refreshTokens = null;
  }
}
