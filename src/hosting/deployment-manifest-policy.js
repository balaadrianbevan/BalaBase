/*
 * BALABASE HOSTING DEPLOYMENT MANIFEST POLICY
 * Validates deployment intent; does not deploy workloads.
 * FOR THE GLORY OF YAHUAH
 */

const SERVICE_NAME = /^[a-z][a-z0-9-]{1,62}$/;
const REGION = /^(?=.{2,32}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/;

export class DeploymentManifestError extends Error {
  constructor(message, code = "INVALID_DEPLOYMENT_MANIFEST") {
    super(message);
    this.name = "DeploymentManifestError";
    this.code = code;
  }
}

export function validateDeploymentManifest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    throw new DeploymentManifestError("A plain deployment manifest object is required.");
  }
  const allowed = new Set(["service", "runtime", "region", "port", "replicas", "healthPath"]);
  if (Reflect.ownKeys(input).some(key => typeof key !== "string" || !allowed.has(key))) {
    throw new DeploymentManifestError("The deployment manifest contains unsupported fields.");
  }
  if (typeof input.service !== "string" || !SERVICE_NAME.test(input.service)) {
    throw new DeploymentManifestError("Deployment service name is invalid.");
  }
  if (input.runtime !== "nodejs22") {
    throw new DeploymentManifestError("Deployment runtime is not supported.", "UNSUPPORTED_DEPLOYMENT_RUNTIME");
  }
  if (typeof input.region !== "string" || !REGION.test(input.region)) {
    throw new DeploymentManifestError("Deployment region is invalid.");
  }
  const port = input.port ?? 3000;
  const replicas = input.replicas ?? 1;
  const healthPath = input.healthPath ?? "/health";
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 ||
      !Number.isSafeInteger(replicas) || replicas < 1 || replicas > 10) {
    throw new DeploymentManifestError("Deployment resource settings are invalid.");
  }
  if (typeof healthPath !== "string" || !/^\/[a-zA-Z0-9/_-]{1,100}$/.test(healthPath) ||
      healthPath.includes("//") || healthPath.split("/").some(part => part === "." || part === "..")) {
    throw new DeploymentManifestError("Deployment health path is invalid.");
  }
  return Object.freeze({ service: input.service, runtime: input.runtime, region: input.region, port, replicas, healthPath });
}
