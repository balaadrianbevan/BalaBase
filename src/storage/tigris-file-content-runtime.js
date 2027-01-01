/*
 * BALABASE REMOTE FILE CONTENT RUNTIME
 * Explicit opt-in S3-compatible content storage for project file objects.
 * Existing local storage remains the default and no credentials are logged.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";
import {
  S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand,
  DeleteObjectCommand, ListObjectsV2Command
} from "@aws-sdk/client-s3";
import { S3CompatibleObjectStorageAdapter } from "./s3-compatible-object-storage-adapter.js";

function required(env, name) {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(name + " is required when remote file storage is enabled.");
  }
  return value.trim();
}

export function createTigrisFileContentRuntime(options = {}) {
  const env = options.env ?? process.env;
  const provider = String(env.BALABASE_FILE_STORAGE_PROVIDER ?? "local").trim().toLowerCase();
  if (provider === "local") {
    return Object.freeze({
      provider: "local-filesystem",
      contentStore: null,
      async checkConnection() { return { connected: true, provider: "local-filesystem" }; },
      async close() { return false; }
    });
  }
  if (provider !== "tigris" && provider !== "s3" && provider !== "s3-compatible") {
    throw new Error("BALABASE_FILE_STORAGE_PROVIDER must be local, tigris, s3, or s3-compatible.");
  }

  const endpoint = required(env, "BALABASE_TIGRIS_ENDPOINT");
  const endpointUrl = new URL(endpoint);
  if (endpointUrl.protocol !== "https:" || endpointUrl.username || endpointUrl.password ||
      endpointUrl.search || endpointUrl.hash) {
    throw new Error("BALABASE_TIGRIS_ENDPOINT must be a clean HTTPS URL.");
  }
  const bucket = required(env, "BALABASE_TIGRIS_BUCKET");
  const accessKeyId = required(env, "BALABASE_TIGRIS_ACCESS_KEY_ID");
  const secretAccessKey = required(env, "BALABASE_TIGRIS_SECRET_ACCESS_KEY");
  const region = String(env.BALABASE_TIGRIS_REGION ?? "auto").trim() || "auto";
  const prefix = env.BALABASE_FILE_STORAGE_PREFIX ?? "balabase/file-objects";
  const client = options.client ?? new S3Client({
    endpoint: endpointUrl.toString(), region, forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }, maxAttempts: 3
  });
  const adapterOptions = {
    client,
    commands: options.commands ?? {
      PutObjectCommand, GetObjectCommand, HeadObjectCommand,
      DeleteObjectCommand, ListObjectsV2Command
    },
    bucket,
    prefix
  };
  const adapter = options.adapter ?? (options.adapterFactory
    ? options.adapterFactory(adapterOptions)
    : new S3CompatibleObjectStorageAdapter(adapterOptions));

  const contentStore = Object.freeze({
    providerName: "BalaBase Tigris File Content",
    async putObject({ storedName, body, contentType }) {
      if (typeof storedName !== "string" || !storedName.trim()) throw new TypeError("A stored file name is required.");
      if (!Buffer.isBuffer(body) && !(body instanceof Uint8Array)) throw new TypeError("Remote file content must be bytes.");
      const bytes = Buffer.from(body);
      const expected = createHash("sha256").update(bytes).digest("hex");
      let receipt;
      try {
        receipt = await adapter.putObject({ key: storedName, body: bytes, contentType, ifAbsent: true });
      } catch (error) {
        // A parallel read-through migration may have created this exact key.
        // Reuse it only when its bytes and checksum match; never delete a
        // conflicting object owned by the concurrent request.
        if (error?.code !== "OBJECT_ALREADY_EXISTS") throw error;
        const existing = await adapter.getObject({ key: storedName });
        if (existing && Buffer.from(existing.body).equals(bytes) &&
            existing.checksumSha256 === expected) {
          return { key: storedName, size: bytes.length, checksumSha256: expected, verified: true, reusedExisting: true };
        }
        throw error;
      }
      try {
        if (receipt?.size !== bytes.length || receipt?.checksumSha256 !== expected) {
          throw Object.assign(new Error("Remote file upload receipt failed integrity verification."), { code: "FILE_CONTENT_WRITE_UNVERIFIED" });
        }
        const verified = await adapter.getObject({ key: storedName });
        if (!verified || !Buffer.from(verified.body).equals(bytes) ||
            verified.checksumSha256 !== expected) {
          throw Object.assign(new Error("Remote file content failed read-after-write verification."), { code: "FILE_CONTENT_READBACK_FAILED" });
        }
        return { ...receipt, verified: true };
      } catch (error) {
        try { await adapter.deleteObject({ key: storedName }); }
        catch { error.cleanupPending = true; }
        throw error;
      }
    },
    async getObject({ storedName }) {
      const result = await adapter.getObject({ key: storedName });
      if (!result) throw Object.assign(new Error("Remote file content was not found."), { code: "FILE_CONTENT_NOT_FOUND" });
      return Buffer.from(result.body);
    },
    async deleteObject({ storedName }) {
      return adapter.deleteObject({ key: storedName });
    },
    async checkConnection() {
      const result = await adapter.checkConnection();
      return { ...result, provider: "tigris", bucket };
    }
  });

  let closed = false;
  return Object.freeze({
    provider: "tigris",
    contentStore,
    async checkConnection() {
      if (closed) return { connected: false, provider: "tigris", reason: "closed" };
      return contentStore.checkConnection();
    },
    async close() {
      if (closed) return false;
      closed = true;
      if (!options.client) client.destroy?.();
      return true;
    }
  });
}
