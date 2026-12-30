/*
 * BALABASE S3-COMPATIBLE OBJECT STORAGE ADAPTER
 * Uses an injected S3 client and command constructors; no provider is configured by default.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";
import { normalizeObjectKey, validateObjectStorageProvider } from "./object-storage-provider-contract.js";

function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}
async function bodyBuffer(body) {
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return Buffer.from(body);
  if (body && typeof body.transformToByteArray === "function") {
    return Buffer.from(await body.transformToByteArray());
  }
  if (body && body[Symbol.asyncIterator]) {
    const chunks = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  throw new TypeError("S3 object response body is not a readable byte stream.");
}
function mapS3Error(error) {
  const status = error?.$metadata?.httpStatusCode ?? error?.statusCode;
  if (status === 404 || error?.name === "NoSuchKey" || error?.Code === "NoSuchKey") return null;
  if (status === 412 || error?.name === "PreconditionFailed") {
    return Object.assign(new Error("Object already exists."), { code: "OBJECT_ALREADY_EXISTS" });
  }
  return error;
}
export class S3CompatibleObjectStorageAdapter {
  constructor({ client, commands, bucket, prefix = "", capabilities = {} } = {}) {
    if (!client || typeof client.send !== "function") throw new TypeError("An S3-compatible command client is required.");
    const requiredCommands = ["PutObjectCommand", "GetObjectCommand", "HeadObjectCommand", "DeleteObjectCommand", "ListObjectsV2Command"];
    if (!commands || requiredCommands.some(name => typeof commands[name] !== "function")) {
      throw new TypeError("S3-compatible command constructors are required.");
    }
    if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
      throw new TypeError("A valid object storage bucket name is required.");
    }
    if (typeof prefix !== "string" || (prefix && normalizeObjectKey(prefix.replace(/\/$/, "")) !== prefix.replace(/\/$/, ""))) {
      throw new TypeError("The object storage prefix is invalid.");
    }
    const declared = {
      conditionalCreate: true,
      immutableRetention: capabilities.immutableRetention === true,
      versionedObjects: capabilities.versionedObjects === true,
      sha256Checksums: true
    };
    this.client = client;
    this.commands = commands;
    this.bucket = bucket;
    this.prefix = prefix ? prefix.replace(/\/$/, "") + "/" : "";
    this.capabilities = Object.freeze(declared);
    validateObjectStorageProvider(this, { name: "BalaBase S3-Compatible Object Storage", capabilities: this.capabilities });
  }
  keyFor(key) {
    normalizeObjectKey(key);
    return this.prefix + key;
  }
  keyFromProvider(key) {
    if (typeof key !== "string" || !key.startsWith(this.prefix)) return null;
    const clean = key.slice(this.prefix.length);
    try { return normalizeObjectKey(clean); } catch { return null; }
  }
  async putObject({ key, body, ifAbsent = false, contentType = "application/octet-stream" } = {}) {
    if (!Buffer.isBuffer(body) && !(body instanceof Uint8Array)) throw new TypeError("Object body must be a Buffer or Uint8Array.");
    if (typeof contentType !== "string" || !contentType.trim() || contentType.length > 256) throw new TypeError("Object content type is invalid.");
    const data = Buffer.from(body);
    const checksum = digest(data);
    try {
      await this.client.send(new this.commands.PutObjectCommand({
        Bucket: this.bucket, Key: this.keyFor(key), Body: data,
        ContentType: contentType, ChecksumSHA256: createHash("sha256").update(data).digest("base64"),
        ...(ifAbsent ? { IfNoneMatch: "*" } : {})
      }));
    } catch (error) { throw mapS3Error(error); }
    return { key, size: data.length, checksumSha256: checksum };
  }
  async getObject({ key } = {}) {
    let response;
    try {
      response = await this.client.send(new this.commands.GetObjectCommand({ Bucket: this.bucket, Key: this.keyFor(key), ChecksumMode: "ENABLED" }));
    } catch (error) {
      const mapped = mapS3Error(error);
      if (mapped === null) return null;
      throw mapped;
    }
    const body = await bodyBuffer(response.Body);
    const checksumSha256 = digest(body);
    if (response.ChecksumSHA256) {
      const expected = Buffer.from(response.ChecksumSHA256, "base64").toString("hex");
      if (!/^[a-f0-9]{64}$/i.test(expected) || expected !== checksumSha256) {
        throw Object.assign(new Error("Remote object checksum verification failed."), {
          code: "OBJECT_CHECKSUM_MISMATCH"
        });
      }
    }
    return { key, body, checksumSha256 };
  }
  async headObject({ key } = {}) {
    let response;
    try {
      response = await this.client.send(new this.commands.HeadObjectCommand({ Bucket: this.bucket, Key: this.keyFor(key), ChecksumMode: "ENABLED" }));
    } catch (error) {
      const mapped = mapS3Error(error);
      if (mapped === null) return null;
      throw mapped;
    }
    const checksum = response.ChecksumSHA256
      ? Buffer.from(response.ChecksumSHA256, "base64").toString("hex")
      : null;
    return {
      key, size: response.ContentLength ?? null,
      lastModified: response.LastModified instanceof Date ? response.LastModified.toISOString() : null,
      checksumSha256: checksum
    };
  }
  async deleteObject({ key } = {}) {
    await this.client.send(new this.commands.DeleteObjectCommand({ Bucket: this.bucket, Key: this.keyFor(key) }));
    return { deleted: true, key };
  }
  async listObjects({ prefix = "", limit = 1000 } = {}) {
    if (typeof prefix !== "string" || (prefix && normalizeObjectKey(prefix.replace(/\/$/, "")) !== prefix.replace(/\/$/, ""))) {
      throw new TypeError("Object list prefix is invalid.");
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new TypeError("Object list limit must be from 1 to 10000.");
    const providerPrefix = this.prefix + prefix;
    const found = [];
    let continuationToken;
    do {
      const response = await this.client.send(new this.commands.ListObjectsV2Command({
        Bucket: this.bucket, Prefix: providerPrefix,
        MaxKeys: Math.min(1000, limit - found.length),
        ...(continuationToken ? { ContinuationToken: continuationToken } : {})
      }));
      for (const item of response.Contents || []) {
        const key = this.keyFromProvider(item.Key);
        if (key !== null) found.push({ key, size: item.Size ?? null });
        if (found.length >= limit) break;
      }
      continuationToken = found.length >= limit ? null : response.IsTruncated ? response.NextContinuationToken : null;
    } while (continuationToken);
    return found.sort((a, b) => a.key.localeCompare(b.key));
  }
  async checkConnection() {
    try {
      await this.client.send(new this.commands.ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.prefix, MaxKeys: 1 }));
      return { connected: true };
    } catch { return { connected: false }; }
  }
}
