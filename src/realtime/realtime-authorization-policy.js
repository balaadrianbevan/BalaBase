/*
 * BALABASE REALTIME AUTHORIZATION POLICY
 * Authorization boundary for future realtime transports.
 * FOR THE GLORY OF YAHUAH
 */

import { PERMISSIONS } from "../security/permissions.js";

const TOPIC_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

export class RealtimeAuthorizationError extends Error {
  constructor(message, code = "REALTIME_ACCESS_DENIED") {
    super(message);
    this.name = "RealtimeAuthorizationError";
    this.code = code;
  }
}

export class RealtimeAuthorizationPolicy {
  constructor(projectAuthorization) {
    if (!projectAuthorization || typeof projectAuthorization.authorize !== "function") {
      throw new TypeError("Trusted project authorization is required.");
    }
    this.projectAuthorization = projectAuthorization;
  }

  validateTopic(topic) {
    if (typeof topic !== "string" || !TOPIC_PATTERN.test(topic)) {
      throw new RealtimeAuthorizationError("Realtime topic is invalid.", "INVALID_REALTIME_TOPIC");
    }
    return topic;
  }

  validateProjectId(projectId) {
    if (typeof projectId !== "string" || !projectId.trim() || projectId.length > 128) {
      throw new RealtimeAuthorizationError("Realtime project ID is invalid.", "INVALID_REALTIME_PROJECT");
    }
    return projectId.trim();
  }

  async authorizeSubscribe({ securityContext, projectId, topic } = {}) {
    const cleanTopic = this.validateTopic(topic);
    const cleanProjectId = this.validateProjectId(projectId);
    try {
      const access = await this.projectAuthorization.authorize({
        securityContext,
        projectId: cleanProjectId,
        permission: PERMISSIONS.REALTIME_SUBSCRIBE
      });
      return Object.freeze({ allowed: true, action: "subscribe", topic: cleanTopic, projectId: cleanProjectId, access });
    } catch {
      throw new RealtimeAuthorizationError("Realtime subscription is not authorized.");
    }
  }

  async authorizePublish({ securityContext, projectId, topic } = {}) {
    const cleanTopic = this.validateTopic(topic);
    const cleanProjectId = this.validateProjectId(projectId);
    try {
      const access = await this.projectAuthorization.authorize({
        securityContext,
        projectId: cleanProjectId,
        permission: PERMISSIONS.REALTIME_PUBLISH
      });
      return Object.freeze({ allowed: true, action: "publish", topic: cleanTopic, projectId: cleanProjectId, access });
    } catch {
      throw new RealtimeAuthorizationError("Realtime publishing is not authorized.");
    }
  }
}
