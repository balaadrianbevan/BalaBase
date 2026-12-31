/*
 * BALABASE TIGRIS FILE CONTENT STORAGE
 * Opt-in remote adapter for uploaded file bytes.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";

const STORED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function validatePrefix(value) {
  if (typeof value !== "string" || !value.trim() ||
      value.startsWith("/") || value.split("/").some(part =>
        !part || part === "." || part === "..")) {
    throw new TypeError("A safe remote file prefix is required.");
  }
  return value.replace(/\/$/, "");
}

export class TigrisFileContentStorage {
  constructor({ objectStorage, prefix = "file-content" } = {}) {
    if (!objectStorage ||
        typeof objectStorage.putObject !== "function" ||
        typeof objectStorage.getObject !== "function" ||
        typeof objectStorage.deleteObject !== "function") {
      throw new TypeError("A compatible Tigris object storage client is required.");
    }
    this.objectStorage = objectStorage;
    this.prefix = validatePrefix(prefix);
  }

  getKey(storedName) {
    if (typeof storedName !== "string" || !STORED_NAME.test(storedName)) {
      throw new TypeError("Invalid internal file storage name.");
    }
    return this.prefix + "/" + storedName;
  }

  async putObject({ storedName, body, contentType = "application/octet-stream" } = {}) {
    const key = this.getKey(storedName);
    if (!Buffer.isBuffer(body) || body.length === 0) {
      throw new TypeError("File content must be a non-empty Buffer.");
    }
    const expectedSha256 = digest(body);
    const result = await this.objectStorage.putObject({ key, body, contentType });
    if (!result?.success || result.key !== key ||
        result.sizeBytes !== body.length || result.sha256 !== expectedSha256) {
      throw new Error("Remote file upload acknowledgement failed verification.");
    }
    return { success: true, key, sizeBytes: body.length, sha256: expectedSha256 };
  }

  async getObject({ storedName } = {}) {
    const key = this.getKey(storedName);
    const result = await this.objectStorage.getObject({ key });
    if (!Buffer.isBuffer(result?.body)) {
      throw new Error("Remote file content is missing or invalid.");
    }
    const actualSha256 = digest(result.body);
    if (result.sizeBytes !== result.body.length || result.sha256 !== actualSha256) {
      throw new Error("Remote file content failed SHA-256 or size verification.");
    }
    return result.body;
  }

  async deleteObject({ storedName } = {}) {
    const key = this.getKey(storedName);
    const result = await this.objectStorage.deleteObject({ key });
    if (result?.success !== true || result.key !== key) {
      throw new Error("Remote file deletion was not confirmed.");
    }
    return { success: true, key };
  }

  async checkConnection() {
    if (typeof this.objectStorage.listObjects !== "function") {
      return {
        connected: false,
        provider: "Tigris S3-compatible object storage",
        prefix: this.prefix,
        reason: "remote-list-probe-unavailable"
      };
    }

    try {
      await this.objectStorage.listObjects({
        prefix: this.prefix + "/",
        maxKeys: 1
      });
      return {
        connected: true,
        provider: "Tigris S3-compatible object storage",
        prefix: this.prefix,
        verification: "authenticated-list-probe-and-per-object-sha256"
      };
    } catch (error) {
      return {
        connected: false,
        provider: "Tigris S3-compatible object storage",
        prefix: this.prefix,
        reason: typeof error?.code === "string" &&
          /^[A-Z0-9_]{1,64}$/.test(error.code)
          ? error.code
          : "remote-storage-probe-failed"
      };
    }
  }
}
