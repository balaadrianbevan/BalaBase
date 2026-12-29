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

    // Do not allow the metadata/quota transaction to commit until the exact
    // remote object can be read back and independently hashed.
    try {
      const verified = await this.objectStorage.getObject({ key });
      if (!Buffer.isBuffer(verified?.body) ||
          verified.body.length !== body.length ||
          verified.sha256 !== expectedSha256 ||
          digest(verified.body) !== expectedSha256 ||
          !verified.body.equals(body)) {
        throw new Error("Remote file object read-after-write verification failed.");
      }
    } catch (error) {
      try { await this.objectStorage.deleteObject({ key }); } catch {}
      throw new Error("Remote file object could not be durably verified before metadata commit.", {
        cause: error
      });
    }

    return {
      success: true, key, sizeBytes: body.length,
      sha256: expectedSha256, verified: true,
      verification: "remote_read_after_write_sha256"
    };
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

  checkConnection() {
    return {
      connected: true,
      provider: "Tigris S3-compatible object storage",
      prefix: this.prefix,
      verification: "per-object-sha256"
    };
  }
}
