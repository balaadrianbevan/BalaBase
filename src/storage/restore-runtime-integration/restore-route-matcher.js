/*
 * BALABASE RESTORE ROUTE MATCHER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreRouteMatcher {
  match(pathname) {
    if (typeof pathname !== "string") {
      return null;
    }

    const match = pathname.match(
      /^\/api\/database\/projects\/([^/]+)\/restore$/
    );

    if (!match) {
      return null;
    }

    let projectId;

    try {
      projectId = decodeURIComponent(match[1]);
    } catch {
      return null;
    }

    if (
      !projectId ||
      projectId.length > 256 ||
      /[\u0000-\u001f\u007f]/.test(projectId)
    ) {
      return null;
    }

    return Object.freeze({ projectId });
  }
}
