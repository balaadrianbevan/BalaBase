export class AccountLifecycleError extends Error {
  constructor(message = "The account lifecycle operation could not be completed.", code = "ACCOUNT_LIFECYCLE_ERROR") {
    super(message);
    this.name = "AccountLifecycleError";
    this.code = code;
  }
}

export class BalaBaseAccountLifecycleService {
  constructor({ userStore, refreshTokenManager, sessionAdministration, resetManager = null, securityAudit = null } = {}) {
    if (!userStore || typeof userStore.getUserById !== "function" ||
        typeof userStore.updateStatus !== "function") {
      throw new AccountLifecycleError("A valid user store is required.", "INVALID_USER_STORE");
    }
    if (!refreshTokenManager || typeof refreshTokenManager.revokeAllForUser !== "function") {
      throw new AccountLifecycleError("Refresh-token revocation is required.", "INVALID_REFRESH_TOKEN_MANAGER");
    }
    if (!sessionAdministration || typeof sessionAdministration.revokeAllSessionsForUser !== "function") {
      throw new AccountLifecycleError("Session revocation is required.", "INVALID_SESSION_ADMINISTRATION");
    }
    if (resetManager && typeof resetManager.invalidateUserTokens !== "function") {
      throw new AccountLifecycleError("A valid password-reset invalidation service is required.", "INVALID_RESET_MANAGER");
    }
    if (securityAudit && typeof securityAudit.record !== "function") {
      throw new AccountLifecycleError("A valid security audit store is required.", "INVALID_SECURITY_AUDIT_STORE");
    }
    this.userStore = userStore;
    this.refreshTokenManager = refreshTokenManager;
    this.sessionAdministration = sessionAdministration;
    this.resetManager = resetManager;
    this.securityAudit = securityAudit;
  }

  async getActiveOrDisabledUser(userId) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 256) {
      throw new AccountLifecycleError("A valid user ID is required.", "INVALID_USER_ID");
    }
    const user = await this.userStore.getUserById(userId);
    if (!user || !["active", "disabled"].includes(user.status)) {
      throw new AccountLifecycleError("The account was not found.", "USER_NOT_FOUND");
    }
    return user;
  }

  async revokeAllCredentials(userId) {
    await this.refreshTokenManager.revokeAllForUser(userId);
    await this.sessionAdministration.revokeAllSessionsForUser(userId);
    await this.resetManager?.invalidateUserTokens(userId);
  }

  async disableAccount(userId) {
    await this.getActiveOrDisabledUser(userId);
    // Disable first so all trusted session and refresh validation rejects
    // the account immediately, even if a credential store is unavailable.
    await this.userStore.updateStatus(userId, "disabled");
    await this.revokeAllCredentials(userId);
    this.securityAudit?.record({
      eventType: "auth.account.disabled",
      userId,
      details: { reason: "operator_disabled" }
    });
    return { success: true, userId, status: "disabled" };
  }

  async enableAccount(userId) {
    await this.getActiveOrDisabledUser(userId);
    // Revoke all prior credentials before reactivation so tokens left behind
    // during a failed disable cannot become valid again.
    await this.revokeAllCredentials(userId);
    await this.userStore.updateStatus(userId, "active");
    try {
      this.securityAudit?.record({
        eventType: "auth.account.enabled",
        userId,
        details: { reason: "operator_enabled" }
      });
    } catch (error) {
      // Do not leave an account active if its reactivation cannot be audited.
      try { await this.userStore.updateStatus(userId, "disabled"); } catch {}
      throw error;
    }
    return { success: true, userId, status: "active" };
  }
}
