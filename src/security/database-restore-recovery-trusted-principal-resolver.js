
/*
 * BALABASE RESTORE TRUSTED PRINCIPAL RESOLVER
 * Version: 1.0.0
 *
 * Resolves authenticated principals exclusively from
 * trusted BalaBase security contexts.
 *
 * Never trusts user IDs supplied by HTTP requests.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  getTrustedUserId,
  isTrustedSecurityContext
} from "./security-context.js";

export class DatabaseRestoreRecoveryTrustedPrincipalResolver {
  resolve(securityContext) {
    if (!isTrustedSecurityContext(securityContext)) {
      throw new Error("Trusted security context required");
    }

    const principalId = getTrustedUserId(securityContext);

    if (
      typeof principalId !== "string" ||
      !principalId.trim()
    ) {
      throw new Error("Authenticated principal unavailable");
    }

    return Object.freeze({
      principalId,
      authenticated: true,
      identitySource: "trusted-security-context"
    });
  }
}
