
/*
 * BALABASE LOGOUT SERVICE
 * Module: Independent Session Termination
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class LogoutError extends Error {
  constructor(
    message,
    code = "LOGOUT_ERROR"
  ) {
    super(message);
    this.name = "LogoutError";
    this.code = code;
  }
}

export class BalaBaseLogoutService {
  constructor(sessionManager) {
    if (
      !sessionManager ||
      typeof sessionManager.revokeSession !== "function"
    ) {
      throw new LogoutError(
        "A valid session manager is required.",
        "INVALID_SESSION_MANAGER"
      );
    }

    this.sessionManager = sessionManager;
  }

  async logout(token) {
    if (
      typeof token !== "string" ||
      token.length < 20 ||
      token.length > 512
    ) {
      throw new LogoutError(
        "A valid session token is required.",
        "INVALID_SESSION_TOKEN"
      );
    }

    const revoked = await this.sessionManager.revokeSession(
      token
    );

    if (!revoked) {
      throw new LogoutError(
        "Session is invalid or has already been revoked.",
        "SESSION_NOT_FOUND"
      );
    }

    return {
      success: true,
      message: "You have successfully logged out."
    };
  }
}
