
/*
 * BALABASE AUTHENTICATION API
 * Module: HTTP Authentication Routes
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js 22+
 */

const SESSION_COOKIE = "__Host-balabase_session";
const LOCAL_SESSION_COOKIE = "balabase_session";
const REFRESH_COOKIE = "__Host-balabase_refresh";
const LOCAL_REFRESH_COOKIE = "balabase_refresh";

const SESSION_MAX_AGE = 15 * 60;
const MAX_BODY_SIZE = 16 * 1024;

function sendJSON(response, status, data, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });

  response.end(JSON.stringify(data));
}

function getCookie(request, cookieName) {
  const cookieHeader = request.headers.cookie || "";

  for (const item of cookieHeader.split(";")) {
    const separator = item.indexOf("=");

    if (separator === -1) continue;

    const name = item.slice(0, separator).trim();
    const value = item.slice(separator + 1).trim();

    if (name === cookieName) {
      return value;
    }
  }

  return null;
}

async function readJSON(request) {
  const contentType = request.headers["content-type"] || "";

  if (!contentType.toLowerCase().startsWith("application/json")) {
    const error = new Error("Content-Type must be application/json.");
    error.status = 415;
    throw error;
  }

  let body = "";
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;

    if (size > MAX_BODY_SIZE) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }

    body += chunk.toString("utf8");
  }

  try {
    const parsed = JSON.parse(body);

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new Error("Invalid request body.");
    }

    return parsed;
  } catch {
    const error = new Error("Invalid JSON request body.");
    error.status = 400;
    throw error;
  }
}

function getCookieName(secureCookies) {
  return secureCookies
    ? SESSION_COOKIE
    : LOCAL_SESSION_COOKIE;
}

function appendCookie(response, cookie) {
  const existing = response.getHeader("Set-Cookie");
  const cookies = existing === undefined ? [] : Array.isArray(existing) ? existing : [existing];
  response.setHeader("Set-Cookie", [...cookies, cookie]);
}

function setSessionCookie(response, token, secureCookies) {
  const cookieName = getCookieName(secureCookies);

  const attributes = [
    `${cookieName}=${token}`,
    "Path=/",
    "HttpOnly",
    secureCookies ? "SameSite=None" : "SameSite=Strict",
    ...(secureCookies ? ["Partitioned"] : []),
    `Max-Age=${SESSION_MAX_AGE}`
  ];

  if (secureCookies) {
    attributes.push("Secure");
  }

  appendCookie(response, attributes.join("; "));
}

function refreshCookieName(secureCookies) {
  return secureCookies ? REFRESH_COOKIE : LOCAL_REFRESH_COOKIE;
}

function setRefreshCookie(response, token, secureCookies) {
  appendCookie(response, [
    `${refreshCookieName(secureCookies)}=${token}`, `Path=${secureCookies ? "/" : "/api/auth"}`, "HttpOnly", secureCookies ? "SameSite=None" : "SameSite=Strict",
    ...(secureCookies ? ["Partitioned"] : []), "Max-Age=2592000", ...(secureCookies ? ["Secure"] : [])
  ].join("; "));
}

function clearRefreshCookie(response, secureCookies) {
  appendCookie(response, [
    `${refreshCookieName(secureCookies)}=`, `Path=${secureCookies ? "/" : "/api/auth"}`, "HttpOnly", secureCookies ? "SameSite=None" : "SameSite=Strict",
    ...(secureCookies ? ["Partitioned"] : []), "Max-Age=0", ...(secureCookies ? ["Secure"] : [])
  ].join("; "));
}

function clearSessionCookie(response, secureCookies) {
  const cookieName = getCookieName(secureCookies);

  const attributes = [
    `${cookieName}=`,
    "Path=/",
    "HttpOnly",
    secureCookies ? "SameSite=None" : "SameSite=Strict",
    ...(secureCookies ? ["Partitioned"] : []),
    "Max-Age=0"
  ];

  if (secureCookies) {
    attributes.push("Secure");
  }

  appendCookie(response, attributes.join("; "));
}

function publicUser(user) {
  if (!user) return null;

  return {
    id: user.id,
    email: user.email ?? null,
    phoneNumber: user.phoneNumber ?? null,
    emailVerified: user.emailVerified === true,
    phoneVerified: user.phoneVerified === true
  };
}

function errorStatus(error) {
  if (error.status) return error.status;

  switch (error.code) {
    case "EMAIL_ALREADY_EXISTS":
    case "PHONE_ALREADY_EXISTS":
      return 409;

    case "PHONE_VERIFICATION_RATE_LIMITED":
      return 429;
    case "INVALID_PHONE_NUMBER":
    case "CONTACT_REQUIRED":
      return 400;

    case "INVALID_EMAIL":
    case "INVALID_PASSWORD":
    case "INVALID_OR_EXPIRED_PHONE_VERIFICATION":
    case "INVALID_OR_EXPIRED_VERIFICATION":
    case "INVALID_OR_EXPIRED_RESET":
    case "INVALID_OR_EXPIRED_TOKEN":
    case "INVALID_NEW_PASSWORD":
    case "INVALID_MFA_CODE":
    case "MFA_ENROLLMENT_UNAVAILABLE":
    case "PASSWORD_UNCHANGED":
      return 400;

    case "MFA_ALREADY_ENABLED":
      return 409;

    case "MFA_REQUIRED":
    case "MFA_VERIFICATION_REQUIRED":
    case "INVALID_REFRESH_TOKEN":
    case "REFRESH_TOKEN_REPLAY_DETECTED":
      return 401;

    case "INVALID_CREDENTIALS":
    case "SESSION_NOT_FOUND":
    case "INVALID_SESSION_TOKEN":
      return 401;

    default:
      return 500;
  }
}

export function createAuthenticationRoutes(
  authenticationSystem,
  options = {}
) {
  if (
    !authenticationSystem ||
    !authenticationSystem.registration ||
    !authenticationSystem.login ||
    !authenticationSystem.logout ||
    !authenticationSystem.sessionManager ||
    !authenticationSystem.userStore
  ) {
    throw new Error(
      "A valid BalaBase authentication system is required."
    );
  }

  const secureCookies = options.secureCookies !== false;
  const allowedOrigin = options.allowedOrigin;

  return async function authenticationHandler(request, response) {
    let routeForAudit = null;
    let loginSucceeded = false;
    try {
      const requestURL = new URL(
        request.url,
        "http://localhost"
      );

      const route = requestURL.pathname;
      routeForAudit = route;
      const method = request.method;

      response.setHeader("X-Content-Type-Options", "nosniff");

      // Only these authentication routes are handled here.
      const sessionCollectionRoute = route === "/api/auth/sessions";
      const sessionItemMatch = route.match(/^\/api\/auth\/sessions\/([A-Za-z0-9-]{16,64})$/);
      const knownRoutes = [
        "/api/auth/register",
        "/api/auth/login",
        "/api/auth/logout",
        "/api/auth/me",
        "/api/auth/verification/request",
        "/api/auth/verification/confirm",
        "/api/auth/phone-verification/request",
        "/api/auth/phone-verification/confirm",
        "/api/auth/refresh",
        "/api/auth/mfa/enrollment",
        "/api/auth/mfa/confirm",
        "/api/auth/mfa/disable",
        "/api/auth/password-reset/request",
        "/api/auth/password-reset/confirm",
        "/api/auth/password/change",
        "/api/auth/security-events"
      ];

      if (!knownRoutes.includes(route) && !sessionCollectionRoute && !sessionItemMatch) {
        return sendJSON(response, 404, {
          success: false,
          error: "Route not found."
        });
      }

      // Prevent unexpected HTTP methods.
      const allowedMethods = {
        "/api/auth/register": ["POST"],
        "/api/auth/login": ["POST"],
        "/api/auth/logout": ["POST"],
        "/api/auth/me": ["GET"],
        "/api/auth/verification/request": ["POST"],
        "/api/auth/verification/confirm": ["POST"],
        "/api/auth/phone-verification/request": ["POST"],
        "/api/auth/phone-verification/confirm": ["POST"],
        "/api/auth/refresh": ["POST"],
        "/api/auth/mfa/enrollment": ["POST"],
        "/api/auth/mfa/confirm": ["POST"],
        "/api/auth/mfa/disable": ["POST"],
        "/api/auth/password-reset/request": ["POST"],
        "/api/auth/password-reset/confirm": ["POST"],
        "/api/auth/password/change": ["POST"],
        "/api/auth/sessions": ["GET"],
        "/api/auth/security-events": ["GET"]
      };
      if (sessionItemMatch) allowedMethods[route] = ["DELETE"];

      if (!allowedMethods[route].includes(method)) {
        return sendJSON(
          response,
          405,
          {
            success: false,
            error: "Method not allowed."
          },
          {
            Allow: allowedMethods[route].join(", ")
          }
        );
      }

      // Browser state-changing requests must come from
      // the configured application origin.
      if (method === "POST" || method === "DELETE") {
        if (!allowedOrigin) {
          return sendJSON(response, 503, {
            success: false,
            error: "Authentication API origin is not configured."
          });
        }

        if (request.headers.origin !== allowedOrigin) {
          return sendJSON(response, 403, {
            success: false,
            error: "Request origin not allowed."
          });
        }
      }

      // PHONE OWNERSHIP VERIFICATION
      if (route === "/api/auth/phone-verification/request") {
        if (!authenticationSystem.phoneVerification) {
          return sendJSON(response, 503, { success: false, error: "Phone verification delivery is not configured.", code: "PHONE_VERIFICATION_UNAVAILABLE" });
        }
        const body = await readJSON(request);
        const result = await authenticationSystem.phoneVerification.requestVerification(body.phoneNumber);
        return sendJSON(response, 200, result);
      }
      if (route === "/api/auth/phone-verification/confirm") {
        if (!authenticationSystem.phoneVerification) {
          return sendJSON(response, 503, { success: false, error: "Phone verification delivery is not configured.", code: "PHONE_VERIFICATION_UNAVAILABLE" });
        }
        const body = await readJSON(request);
        const result = await authenticationSystem.phoneVerification.verifyPhoneNumber(body.phoneNumber, body.code);
        authenticationSystem.securityAudit?.record({ eventType: "auth.phone_verified", userId: result.userId });
        return sendJSON(response, 200, { success: result.success });
      }

      // EMAIL VERIFICATION REQUEST
      if (route === "/api/auth/verification/request") {
        if (!authenticationSystem.emailVerification) {
          return sendJSON(response, 503, {
            success: false,
            error: "Email verification delivery is not configured.",
            code: "EMAIL_VERIFICATION_UNAVAILABLE"
          });
        }

        const body = await readJSON(request);
        const result = await authenticationSystem.emailVerification.requestVerification(body.email);
        return sendJSON(response, 200, result);
      }

      // EMAIL VERIFICATION CONFIRMATION
      if (route === "/api/auth/verification/confirm") {
        if (!authenticationSystem.emailVerification) {
          return sendJSON(response, 503, {
            success: false,
            error: "Email verification delivery is not configured.",
            code: "EMAIL_VERIFICATION_UNAVAILABLE"
          });
        }

        const body = await readJSON(request);
        const result = await authenticationSystem.emailVerification.verifyEmail(body.token);
        if (!result.alreadyVerified) {
          authenticationSystem.securityAudit?.record({
            eventType: "auth.email_verified",
            userId: result.userId
          });
        }
        return sendJSON(response, 200, {
          success: result.success,
          alreadyVerified: result.alreadyVerified
        });
      }

      // ROTATE THE HTTP-ONLY REFRESH TOKEN
      if (route === "/api/auth/refresh") {
        if (!authenticationSystem.refreshTokens) {
          return sendJSON(response, 503, { success: false, error: "Refresh-token service is unavailable." });
        }
        const refreshToken = getCookie(request, refreshCookieName(secureCookies));
        if (!refreshToken) {
          clearRefreshCookie(response, secureCookies);
          return sendJSON(response, 401, { success: false, error: "Refresh token is unavailable." });
        }
        let renewed;
        try {
          if (typeof authenticationSystem.renewSessionFromRefresh !== "function") {
            return sendJSON(response, 503, { success: false, error: "Session renewal is unavailable." });
          }
          renewed = await authenticationSystem.renewSessionFromRefresh(refreshToken, {
            userAgent: request.headers["user-agent"]
          });
        } catch (error) {
          if (error.code === "REFRESH_TOKEN_REPLAY_DETECTED" && error.userId) {
            // Revoke every refresh family before deleting access sessions.
            // Otherwise a different still-valid family could mint a new session
            // immediately after replay response handling.
            if (
              !authenticationSystem.refreshTokens ||
              typeof authenticationSystem.refreshTokens.revokeAllForUser !== "function"
            ) {
              return sendJSON(response, 503, {
                success: false,
                error: "Account credential revocation is unavailable."
              });
            }
            await authenticationSystem.refreshTokens.revokeAllForUser(error.userId);
            await authenticationSystem.sessionAdministration.revokeAllSessionsForUser(error.userId);
            authenticationSystem.securityAudit?.record({
              eventType: "auth.refresh.replay_detected",
              userId: error.userId,
              details: { reason: "refresh_token_replay" }
            });
            await authenticationSystem.securityNotifications?.notify(error.userId, "auth.refresh.replay_detected");
            clearSessionCookie(response, secureCookies);
            clearRefreshCookie(response, secureCookies);
          }
          if (
            error.code === "INVALID_REFRESH_TOKEN" ||
            error.code === "REFRESH_TOKEN_REPLAY_DETECTED"
          ) {
            clearSessionCookie(response, secureCookies);
            clearRefreshCookie(response, secureCookies);
          }
          throw error;
        }
        try {
          authenticationSystem.securityAudit?.record({
            eventType: "auth.refresh.rotated",
            userId: renewed.userId
          });
        } catch (error) {
          try { await authenticationSystem.refreshTokens.revoke(renewed.refreshToken); } catch {}
          try {
            await authenticationSystem.sessionAdministration.revokeSessionById(
              renewed.userId,
              renewed.session.sessionId
            );
          } catch {}
          clearSessionCookie(response, secureCookies);
          clearRefreshCookie(response, secureCookies);
          throw error;
        }
        setSessionCookie(response, renewed.session.token, secureCookies);
        setRefreshCookie(response, renewed.refreshToken, secureCookies);
        return sendJSON(response, 200, { success: true, message: "Session renewed." });
      }

      // MFA ENROLLMENT AND MANAGEMENT
      if (route.startsWith("/api/auth/mfa/")) {
        if (!authenticationSystem.mfa) {
          return sendJSON(response, 503, { success: false, error: "MFA is not configured by the host.", code: "MFA_UNAVAILABLE" });
        }
        const cookieName = getCookieName(secureCookies);
        const token = getCookie(request, cookieName);
        const currentSession = token ? await authenticationSystem.sessionManager.validateSession(token) : null;
        if (!currentSession) return sendJSON(response, 401, { success: false, error: "Authentication required." });
        const body = await readJSON(request);
        await authenticationSystem.login.verifyPrimaryAuthentication({
          userId: currentSession.userId,
          password: body.password
        });
        if (route === "/api/auth/mfa/enrollment") {
          const result = authenticationSystem.mfa.beginEnrollment(currentSession.userId);
          authenticationSystem.securityAudit?.record({ eventType: "auth.mfa.enrollment.started", userId: currentSession.userId, details: { factor: "totp" } });
          return sendJSON(response, 200, result);
        }
        if (route === "/api/auth/mfa/confirm") {
          const result = authenticationSystem.mfa.confirmEnrollment(currentSession.userId, body.code);
          authenticationSystem.securityAudit?.record({ eventType: "auth.mfa.enrollment.completed", userId: currentSession.userId, details: { factor: "totp" } });
          await authenticationSystem.securityNotifications?.notify(currentSession.userId, "auth.mfa.enrollment.completed");
          return sendJSON(response, 200, result);
        }
        if (route === "/api/auth/mfa/disable") {
          const result = await authenticationSystem.mfa.disableWithRevocation(
            currentSession.userId,
            body.code,
            {
              revokeRefreshTokens: async userId => {
                if (!authenticationSystem.refreshTokens) {
                  throw new Error("Refresh-token revocation is unavailable.");
                }
                await authenticationSystem.refreshTokens.revokeAllForUser(userId);
              },
              revokeSessions: userId =>
                authenticationSystem.sessionAdministration.revokeAllSessionsForUser(userId)
            }
          );
          authenticationSystem.securityAudit?.record({ eventType: "auth.mfa.disabled", userId: currentSession.userId, details: { factor: "totp" } });
          await authenticationSystem.securityNotifications?.notify(currentSession.userId, "auth.mfa.disabled");
          clearSessionCookie(response, secureCookies);
          clearRefreshCookie(response, secureCookies);
          return sendJSON(response, 200, result);
        }
      }

      // PASSWORD RECOVERY
      if (route === "/api/auth/password-reset/request") {
        if (!authenticationSystem.passwordReset) {
          return sendJSON(response, 503, { success: false, error: "Password recovery delivery is not configured.", code: "PASSWORD_RESET_UNAVAILABLE" });
        }
        const body = await readJSON(request);
        const result = await authenticationSystem.passwordReset.requestPasswordReset(body.email);
        return sendJSON(response, 200, result);
      }
      if (route === "/api/auth/password-reset/confirm") {
        if (!authenticationSystem.passwordReset) {
          return sendJSON(response, 503, { success: false, error: "Password recovery delivery is not configured.", code: "PASSWORD_RESET_UNAVAILABLE" });
        }
        const body = await readJSON(request);
        const result = await authenticationSystem.passwordReset.completePasswordReset(body.token, body.newPassword);
        authenticationSystem.securityAudit?.record({ eventType: "auth.password_reset.completed", userId: result.userId });
        await authenticationSystem.securityNotifications?.notify(result.userId, "auth.password_reset.completed");
        const publicResult = { success: result.success, message: result.message };
        clearSessionCookie(response, secureCookies);
        clearRefreshCookie(response, secureCookies);
        return sendJSON(response, 200, publicResult);
      }

      // AUTHENTICATED PASSWORD CHANGE
      if (route === "/api/auth/password/change") {
        if (!authenticationSystem.credentialManagement) {
          return sendJSON(response, 503, { success: false, error: "Credential management is unavailable." });
        }
        const token = getCookie(request, getCookieName(secureCookies));
        const session = token ? await authenticationSystem.sessionManager.validateSession(token) : null;
        if (!session) return sendJSON(response, 401, { success: false, error: "Authentication required." });
        const body = await readJSON(request);
        const result = await authenticationSystem.credentialManagement.changePassword({
          userId: session.userId,
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
          mfaCode: body.mfaCode
        });
        authenticationSystem.securityAudit?.record({
          eventType: "auth.password_changed",
          userId: session.userId,
          details: { method: "authenticated_change" }
        });
        await authenticationSystem.securityNotifications?.notify(session.userId, "auth.password_changed");
        clearSessionCookie(response, secureCookies);
        clearRefreshCookie(response, secureCookies);
        return sendJSON(response, 200, {
          success: result.success,
          message: result.message
        });
      }

      // REGISTER
      if (route === "/api/auth/register") {
        const body = await readJSON(request);
        let result;
        try {
          result = await authenticationSystem.registration.register({
            email: body.email,
            phoneNumber: body.phoneNumber,
            password: body.password
          });
        } catch (error) {
          if (!["EMAIL_ALREADY_EXISTS", "PHONE_ALREADY_EXISTS"].includes(error.code)) throw error;
          // Match the successful registration response so this endpoint
          // does not reveal whether a supplied contact already has an account.
          return sendJSON(response, 202, {
            success: true,
            message: "If this contact can be registered, account setup can continue."
          });
        }

        authenticationSystem.securityAudit?.record({
          eventType: "auth.registration.succeeded",
          userId: result.user.id,
          details: { method: result.user.phoneNumber && !result.user.email ? "phone_password" : "email_password" }
        });

        return sendJSON(response, 202, {
          success: true,
          message: "If this contact can be registered, account setup can continue."
        });
      }

      // LOGIN
      if (route === "/api/auth/login") {
        const body = await readJSON(request);

        const result =
          await authenticationSystem.login.login({
            identifier: body.identifier || body.email || body.phoneNumber,
            password: body.password,
            mfaCode: body.mfaCode,
            sessionMetadata: { deviceName: body.deviceName, userAgent: request.headers["user-agent"] }
          });

        loginSucceeded = true;
        let refresh = null;
        try {
          if (authenticationSystem.refreshTokens) {
            refresh = authenticationSystem.refreshTokens.issue(
              result.user.id,
              result.session.sessionId
            );
          }
          authenticationSystem.securityAudit?.record({
            eventType: "auth.login.succeeded",
            userId: result.user.id,
            details: { method: result.user.phoneNumber && !result.user.email ? "phone_password" : "email_password" }
          });
        } catch (error) {
          if (refresh) {
            try { await authenticationSystem.refreshTokens.revoke(refresh.token); } catch {}
          }
          try { await authenticationSystem.logout.logout(result.session.token); } catch {}
          clearSessionCookie(response, secureCookies);
          clearRefreshCookie(response, secureCookies);
          throw error;
        }

        setSessionCookie(
          response,
          result.session.token,
          secureCookies
        );
        if (refresh) setRefreshCookie(response, refresh.token, secureCookies);

        return sendJSON(response, 200, {
          success: true,
          message: result.message,
          user: publicUser(result.user),
          expiresAt: result.session.expiresAt
        });
      }

      // LOGOUT
      if (route === "/api/auth/logout") {
        const cookieName = getCookieName(secureCookies);
        const token = getCookie(request, cookieName);
        const refreshToken = getCookie(request, refreshCookieName(secureCookies));

        if (!token) {
          if (refreshToken) {
            if (
              !authenticationSystem.refreshTokens ||
              typeof authenticationSystem.refreshTokens.revoke !== "function"
            ) {
              return sendJSON(response, 503, {
                success: false,
                error: "Refresh-token revocation is unavailable."
              });
            }
            await authenticationSystem.refreshTokens.revoke(refreshToken);
            clearSessionCookie(response, secureCookies);
            clearRefreshCookie(response, secureCookies);
            return sendJSON(response, 200, {
              success: true,
              message: "Successfully logged out."
            });
          }

          clearSessionCookie(response, secureCookies);
          clearRefreshCookie(response, secureCookies);
          return sendJSON(response, 401, {
            success: false,
            error: "No active session was found."
          });
        }

        const currentSession = await authenticationSystem.sessionManager.validateSession(token);
        // Invalidate the renewable credential first. If this fails, retain
        // the access session rather than leaving a refresh token that could
        // recreate a session after logout.
        if (refreshToken) {
          if (
            !authenticationSystem.refreshTokens ||
            typeof authenticationSystem.refreshTokens.revoke !== "function"
          ) {
            return sendJSON(response, 503, {
              success: false,
              error: "Refresh-token revocation is unavailable."
            });
          }
          await authenticationSystem.refreshTokens.revoke(refreshToken);
        }
        await authenticationSystem.logout.logout(token);
        if (currentSession) authenticationSystem.securityAudit?.record({ eventType: "auth.logout.succeeded", userId: currentSession.userId });

        clearSessionCookie(response, secureCookies);
        clearRefreshCookie(response, secureCookies);

        return sendJSON(response, 200, {
          success: true,
          message: "Successfully logged out."
        });
      }

      // SESSION / DEVICE MANAGEMENT
      if (sessionCollectionRoute || sessionItemMatch) {
        const cookieName = getCookieName(secureCookies);
        const token = getCookie(request, cookieName);
        if (!token) {
          return sendJSON(response, 401, {
            success: false,
            error: "Authentication required."
          });
        }
        const currentSession = await authenticationSystem.sessionManager.validateSession(token);
        if (!currentSession) {
          clearSessionCookie(response, secureCookies);
          return sendJSON(response, 401, {
            success: false,
            error: "Session is invalid or expired."
          });
        }
        if (sessionCollectionRoute) {
          const sessions = await authenticationSystem.sessionAdministration.listSessionsForUser(currentSession.userId);
          return sendJSON(response, 200, {
            success: true,
            sessions: sessions.map(session => ({
              sessionId: session.sessionId,
              createdAt: session.createdAt,
              expiresAt: session.expiresAt,
              deviceName: session.deviceName,
              userAgent: session.userAgent,
              lastSeenAt: session.lastSeenAt
            }))
          });
        }
        // Fail closed if refresh-token revocation is unavailable. Deleting
        // only the access session could leave a refresh credential able to
        // recreate it.
        if (
          !authenticationSystem.refreshTokens ||
          typeof authenticationSystem.refreshTokens.revokeForSession !== "function"
        ) {
          return sendJSON(response, 503, {
            success: false,
            error: "Session credential revocation is unavailable."
          });
        }
        // Revoke refresh credentials before deleting the access session.
        // If this throws, the session remains intact.
        await authenticationSystem.refreshTokens.revokeForSession(
          currentSession.userId,
          sessionItemMatch[1]
        );
        const revoked = await authenticationSystem.sessionAdministration.revokeSessionById(
          currentSession.userId,
          sessionItemMatch[1]
        );
        if (revoked) {
          authenticationSystem.securityAudit?.record({
            eventType: "auth.session.revoked",
            userId: currentSession.userId,
            details: { sessionId: sessionItemMatch[1] }
          });
          await authenticationSystem.securityNotifications?.notify(currentSession.userId, "auth.session.revoked");
        }
        return sendJSON(response, revoked ? 200 : 404, {
          success: revoked,
          message: revoked ? "Session revoked." : "Session not found."
        });
      }

      // CURRENT USER SECURITY EVENT HISTORY
      if (route === "/api/auth/security-events") {
        const token = getCookie(request, getCookieName(secureCookies));
        const session = token ? await authenticationSystem.sessionManager.validateSession(token) : null;
        if (!session) return sendJSON(response, 401, { success: false, error: "Authentication required." });
        if (!authenticationSystem.securityAudit) {
          return sendJSON(response, 503, { success: false, error: "Security audit history is unavailable." });
        }
        const events = authenticationSystem.securityAudit.listForUser(session.userId, 50);
        return sendJSON(response, 200, { success: true, events });
      }

      // CURRENT USER
      if (route === "/api/auth/me") {
        const cookieName = getCookieName(secureCookies);
        const token = getCookie(request, cookieName);

        if (!token) {
          return sendJSON(response, 401, {
            success: false,
            error: "Authentication required."
          });
        }

        const session =
          await authenticationSystem.sessionManager.validateSession(
            token
          );

        if (!session) {
          clearSessionCookie(response, secureCookies);

          return sendJSON(response, 401, {
            success: false,
            error: "Session is invalid or expired."
          });
        }

        const user =
          await authenticationSystem.userStore.getUserById(
            session.userId
          );

        if (!user || user.status !== "active") {
          clearSessionCookie(response, secureCookies);

          return sendJSON(response, 401, {
            success: false,
            error: "Account is unavailable."
          });
        }

        return sendJSON(response, 200, {
          success: true,
          user: publicUser(user)
        });
      }

    } catch (error) {
      if (routeForAudit === "/api/auth/login" && !loginSucceeded) {
        try {
          authenticationSystem.securityAudit?.record({
            eventType: "auth.login.failed",
            userId: error.userId || null,
            details: { method: "password" }
          });
        } catch {
          // Do not let a secondary audit-store failure replace the auth error.
        }
      }
      const status = errorStatus(error);

      const message =
        status >= 500
          ? "An internal authentication error occurred."
          : error.message;

      return sendJSON(response, status, {
        success: false,
        error: message
      });
    }
  };
}
