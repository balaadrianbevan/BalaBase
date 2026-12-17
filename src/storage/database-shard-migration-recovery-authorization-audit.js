
/*
 * BALABASE RECOVERY AUTHORIZATION AUDIT
 * Version: 1.0.0
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class RecoveryAuthorizationAuditError extends Error {
  constructor(message, code = "AUDIT_ERROR") {
    super(message);
    this.name = "RecoveryAuthorizationAuditError";
    this.code = code;
  }
}

function fail(message, code) {
  throw new RecoveryAuthorizationAuditError(message, code);
}

function validId(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 256;
}

function validateEvents(events, request) {
  if (!Array.isArray(events) || events.length === 0) {
    fail("The authorization audit trail is missing.", "AUDIT_EVENTS_MISSING");
  }

  const allowed = new Set([
    "REQUESTED",
    "APPROVED",
    "CONSUMED",
    "EXPIRED"
  ]);

  const seenIds = new Set();
  let requested = false;
  let approvedBy = null;
  let terminal = false;
  let previousTime = 0;

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];

    if (
      !event ||
      !validId(event.eventId) ||
      !validId(event.actorId) ||
      !allowed.has(event.eventType) ||
      !validId(event.requestId) ||
      event.requestId !== request.requestId
    ) {
      fail("An audit event is malformed or out of scope.", "AUDIT_EVENT_INVALID");
    }

    if (seenIds.has(event.eventId)) {
      fail("Duplicate audit event identifier detected.", "AUDIT_DUPLICATE_EVENT");
    }
    seenIds.add(event.eventId);

    const timestamp = Date.parse(event.createdAt);
    if (!Number.isFinite(timestamp) || timestamp < previousTime) {
      fail("Audit event timestamps are invalid or unordered.", "AUDIT_ORDER_INVALID");
    }
    previousTime = timestamp;

    if (terminal) {
      fail("An event appears after a terminal event.", "AUDIT_LIFECYCLE_INVALID");
    }

    if (event.eventType === "REQUESTED") {
      if (requested || index !== 0 || event.actorId !== request.requesterId) {
        fail("Invalid request event sequence.", "AUDIT_LIFECYCLE_INVALID");
      }
      requested = true;
      continue;
    }

    if (!requested) {
      fail("An action exists without a request event.", "AUDIT_LIFECYCLE_INVALID");
    }

    if (event.eventType === "APPROVED") {
      if (approvedBy || event.actorId === request.requesterId) {
        fail("Approval separation-of-duties check failed.", "AUDIT_LIFECYCLE_INVALID");
      }
      approvedBy = event.actorId;
      continue;
    }

    if (event.eventType === "CONSUMED") {
      if (!approvedBy || event.actorId !== approvedBy) {
        fail("Consumption does not match the approving reviewer.", "AUDIT_LIFECYCLE_INVALID");
      }
      terminal = true;
      continue;
    }

    if (event.eventType === "EXPIRED") {
      terminal = true;
    }
  }

  return Object.freeze({
    valid: true,
    eventCount: events.length,
    requested,
    approved: approvedBy !== null,
    consumed: events.some(event => event.eventType === "CONSUMED"),
    expired: events.some(event => event.eventType === "EXPIRED")
  });
}

export class DatabaseShardMigrationRecoveryAuthorizationAudit {
  constructor(options = {}) {
    const { authorizationStore, authorizeRead } = options;

    if (
      !authorizationStore ||
      typeof authorizationStore.getRequest !== "function" ||
      typeof authorizationStore.listEvents !== "function"
    ) {
      fail("A compatible authorization store is required.", "INVALID_STORE");
    }

    if (typeof authorizeRead !== "function") {
      fail("A trusted read-authorization callback is required.", "READ_AUTHORIZATION_REQUIRED");
    }

    this.store = authorizationStore;
    this.authorizeRead = authorizeRead;
    this.closed = false;
  }

  getAuditTrail(input = {}) {
    if (this.closed) {
      fail("Audit service is closed.", "SERVICE_CLOSED");
    }

    const { requestId, userId, projectId, actorId } = input;

    if (![requestId, userId, projectId, actorId].every(validId)) {
      fail("Valid request, user, project, and actor identifiers are required.", "INVALID_SCOPE");
    }

    const request = this.store.getRequest(requestId, userId, projectId);
    if (!request) {
      fail("Authorization request was not found in this scope.", "REQUEST_NOT_FOUND");
    }

    const permission = this.authorizeRead(Object.freeze({
      actorId,
      userId,
      projectId,
      requestId,
      requesterId: request.requesterId,
      approverId: request.approverId
    }));

    if (permission && typeof permission.then === "function") {
      fail("Read authorization must be synchronous.", "ASYNC_AUTHORIZATION_UNSUPPORTED");
    }

    if (permission !== true) {
      fail("The actor is not authorized to read this audit trail.", "AUDIT_READ_DENIED");
    }

    const allEvents = this.store.listEvents(requestId, userId, projectId);
    const integrity = validateEvents(allEvents, request);

    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 25;

    if (!Number.isSafeInteger(page) || page < 1) {
      fail("Page must be a positive integer.", "INVALID_PAGE");
    }

    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      fail("Page size must be between 1 and 100.", "INVALID_PAGE_SIZE");
    }

    const start = (page - 1) * pageSize;
    const events = allEvents.slice(start, start + pageSize);

    return Object.freeze({
      request: Object.freeze({ ...request }),
      integrity,
      pagination: Object.freeze({
        page,
        pageSize,
        totalEvents: allEvents.length,
        totalPages: Math.ceil(allEvents.length / pageSize),
        hasNextPage: start + pageSize < allEvents.length
      }),
      events: Object.freeze(events.map(event => Object.freeze({ ...event }))),
      readOnly: true,
      migrationExecutionAuthorized: false,
      sourceDeletionAuthorized: false,
      routingChangeAuthorized: false
    });
  }

  close() {
    this.closed = true;
    return { success: true };
  }
}
