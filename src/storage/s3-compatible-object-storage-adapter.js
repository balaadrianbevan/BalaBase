/*
 * BALABASE S3-COMPATIBLE OBJECT STORAGE ADAPTER
 * Uses an injected S3 client and command constructors; no provider is configured by default.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { open, mkdir, link, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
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
    if (capabilities.immutableRetention === true || capabilities.versionedObjects === true) {
      throw new TypeError("This adapter does not yet implement object-lock retention or version-aware operations.");
    }
    const declared = {
      conditionalCreate: true,
      immutableRetention: false,
      versionedObjects: false,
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
  async putFile({ key, filePath, ifAbsent = false, contentType = "application/octet-stream" } = {}) {
    if (typeof filePath !== "string" || !filePath.trim()) throw new TypeError("A local file path is required.");
    if (typeof contentType !== "string" || !contentType.trim() || contentType.length > 256) throw new TypeError("Object content type is invalid.");
    const source = resolve(filePath);
    // Open the source once with O_NOFOLLOW so a symlink swap between validation,
    // hashing and upload cannot redirect the read to an unrelated local file.
    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
    const sourceHandle = await open(source, flags);
    let uploadStream;
    try {
      const info = await sourceHandle.stat();
      if (!info.isFile()) throw new TypeError("Upload source must be a regular non-symlink file.");
      const hash = createHash("sha256");
      let hashedSize = 0;
      const hashStream = sourceHandle.createReadStream({ start: 0, autoClose: false });
      for await (const chunk of hashStream) {
        hash.update(chunk);
        hashedSize += chunk.length;
      }
      if (hashedSize !== info.size) {
        throw Object.assign(new Error("Upload source changed while its checksum was being calculated."), {
          code: "UPLOAD_SOURCE_CHANGED"
        });
      }
      const checksum = hash.digest();
      uploadStream = sourceHandle.createReadStream({ start: 0, autoClose: false });
      try {
        await this.client.send(new this.commands.PutObjectCommand({
          Bucket: this.bucket, Key: this.keyFor(key), Body: uploadStream,
          ContentLength: info.size, ContentType: contentType,
          ChecksumSHA256: checksum.toString("base64"),
          ...(ifAbsent ? { IfNoneMatch: "*" } : {})
        }));
      } catch (error) {
        uploadStream.destroy();
        throw mapS3Error(error);
      }
      return { key, size: info.size, checksumSha256: checksum.toString("hex") };
    } finally {
      if (uploadStream && !uploadStream.destroyed) uploadStream.destroy();
      await sourceHandle.close();
    }
  }
  async downloadToFile({ key, destinationPath, expectedChecksum } = {}) {
    if (typeof destinationPath !== "string" || !destinationPath.trim()) throw new TypeError("A download destination path is required.");
    if (expectedChecksum !== undefined && (typeof expectedChecksum !== "string" || !/^[a-f0-9]{64}$/i.test(expectedChecksum))) {
      throw new TypeError("Expected SHA-256 checksum is invalid.");
    }
    const destination = resolve(destinationPath);
    await mkdir(dirname(destination), { recursive: true });
    const temporary = `${destination}.${randomUUID()}.download.tmp`;
    let handle;
    try {
      let response;
      try {
        response = await this.client.send(new this.commands.GetObjectCommand({
          Bucket: this.bucket, Key: this.keyFor(key), ChecksumMode: "ENABLED"
        }));
      } catch (error) {
        const mapped = mapS3Error(error);
        if (mapped === null) throw Object.assign(new Error("Remote object was not found."), { code: "OBJECT_NOT_FOUND" });
        throw mapped;
      }
      handle = await open(temporary, "wx", 0o600);
      const hash = createHash("sha256");
      let size = 0;
      const body = response.Body;
      const writeChunk = async chunk => {
        const data = Buffer.from(chunk);
        await handle.writeFile(data);
        hash.update(data);
        size += data.length;
      };
      if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
        await writeChunk(body);
      } else if (body && typeof body.transformToByteArray === "function") {
        await writeChunk(await body.transformToByteArray());
      } else if (body && body[Symbol.asyncIterator]) {
        for await (const chunk of body) await writeChunk(chunk);
      } else {
        throw new TypeError("S3 object response body is not a readable byte stream.");
      }
      await handle.sync();
      await handle.close();
      handle = null;
      const checksumSha256 = hash.digest("hex");
      const remoteChecksum = response.ChecksumSHA256
        ? Buffer.from(response.ChecksumSHA256, "base64").toString("hex")
        : null;
      if ((expectedChecksum && checksumSha256 !== expectedChecksum.toLowerCase()) ||
          (remoteChecksum && checksumSha256 !== remoteChecksum)) {
        throw Object.assign(new Error("Downloaded object checksum verification failed."), {
          code: "OBJECT_CHECKSUM_MISMATCH"
        });
      }
      await link(temporary, destination);
      await unlink(temporary);
      return { key, destinationPath: destination, size, checksumSha256 };
    } finally {
      if (handle) await handle.close().catch(() => {});
      await unlink(temporary).catch(() => {});
    }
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
