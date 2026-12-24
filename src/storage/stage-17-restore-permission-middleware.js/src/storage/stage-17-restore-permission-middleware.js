/*
 * BALABASE STAGE 17 RESTORE PERMISSION MIDDLEWARE
 * Version: 1.0.0
 *
 * Performs a server-side project permission check
 * before a restore request reaches its controller.
 *
 * FOR THE GLORY OF YAHUAH
 */

export class Stage17RestorePermissionMiddleware {
  constructor(options = {}) {
    if (!options.identityProvider) {
      throw new TypeError("Identity provider is required.");
    }

    if (typeof options.checkPermission !== "function") {
      throw new TypeError("Permission checker is required.");
    }

    this.identityProvider = options.identityProvider;
    this.checkPermission = options.checkPermission;
  }

  handle() {
    return async (request, response, next) => {
      try {
        const identity =
          await this.identityProvider.resolve(request);

        const allowed = await this.checkPermission({
          principalId: identity.principalId,
          projectId: identity.projectId,
          permission: "database:restore"
        });

        if (allowed !== true) {
          return response.status(403).json({
            success: false,
            error: "Restore permission denied."
          });
        }

        request.stage17TrustedIdentity = identity;

        return next();
      } catch {
        return response.status(403).json({
          success: false,
          error: "Authenticated restore access could not be verified."
        });
      }
    };
  }
}
