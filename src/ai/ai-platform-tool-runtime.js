/*
 * BALABASE TRUSTED PLATFORM TOOL RUNTIME
 * Starts with one read-only project metadata capability. No model-supplied code is executed.
 * FOR THE GLORY OF YAHUAH
 */
import { AiToolRegistry } from "./ai-tool-registry.js";

export function createAiPlatformToolRuntime({ projectAuthorization, projectStore, auditStore, timeoutMs = 5000 } = {}) {
  if (!projectAuthorization || typeof projectAuthorization.requireAccess !== "function" ||
      !projectStore || typeof projectStore.getProject !== "function" ||
      !auditStore || typeof auditStore.record !== "function") {
    throw new TypeError("Project authorization, project storage and persistent audit are required for AI tools.");
  }
  const registry = new AiToolRegistry({
    authorize: async ({ securityContext, projectId, permission }) => {
      if (!projectId) return { authorized: false };
      const access = await projectAuthorization.requireAccess({ securityContext, projectId, permission });
      return { authorized: access?.authorized === true, userId: access?.userId };
    },
    audit: event => auditStore.record(event),
    verifyConfirmation: async () => false,
    timeoutMs
  });

  registry.register({
    name: "project.describe",
    description: "Read the name and timestamps of the currently authorized BalaBase project.",
    permission: "project:read",
    risk: "read",
    inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
    async execute({ projectId, signal }) {
      if (signal?.aborted) throw new Error("Tool execution cancelled.");
      const project = await projectStore.getProject(projectId);
      if (!project) throw new Error("Project not found.");
      return Object.freeze({
        id: project.id,
        name: project.name,
        createdAt: project.created_at,
        updatedAt: project.updated_at
      });
    }
  });

  return Object.freeze({ registry });
}
