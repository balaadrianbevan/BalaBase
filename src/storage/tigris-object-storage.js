/*
 * BALABASE TIGRIS S3-COMPATIBLE OBJECT STORAGE
 * Version: 1.2.0
 * Uses the maintained AWS S3 SDK signer and protocol implementation.
 * FOR THE GLORY OF YAHUAH
 */

import { createHash } from "node:crypto";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command
} from "@aws-sdk/client-s3";

const sha256 = value =>
  createHash("sha256").update(value).digest("hex");

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(name + " is required.");
  }
  return value.trim();
}

function validateObjectKey(key) {
  const safeKey = required(key, "Object key");
  if (
    safeKey.startsWith("/") ||
    safeKey.split("/").some(part => !part || part === "." || part === "..")
  ) {
    throw new TypeError(
      "Object key must be a relative path without traversal segments."
    );
  }
  return safeKey;
}

function validatePrefix(prefix) {
  if (typeof prefix !== "string" || prefix.length > 1024 ||
      prefix.includes("\\") || /[%\\u0000-\\u001f\\u007f]/.test(prefix)) {
    throw new TypeError("Object prefix is invalid.");
  }
  if (prefix === "") return prefix;
  const normalized = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  if (!normalized || normalized.split("/").some(part =>
    !part || part === "." || part === ".."
  )) {
    throw new TypeError("Object prefix is invalid.");
  }
  return prefix;
}

async function bodyToBuffer(body) {
  if (!body) {
    throw new Error("Tigris returned an empty object body.");
  }
  if (typeof body.transformToByteArray === "function") {
    return Buffer.from(await body.transformToByteArray());
  }
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    return Buffer.from(body);
  }
  if (typeof body[Symbol.asyncIterator] === "function") {
    const chunks = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  throw new Error("Tigris returned an unsupported object body.");
}

export class TigrisObjectStorageError extends Error {
  constructor(
    message,
    code = "TIGRIS_STORAGE_ERROR",
    status = null
  ) {
    super(message);
    this.name = "TigrisObjectStorageError";
    this.code = code;
    this.status = status;
  }
}

function toStorageError(error) {
  const candidate =
    error?.$metadata?.httpStatusCode ??
    error?.statusCode ??
    error?.status;
  const status = Number.isInteger(Number(candidate))
    ? Number(candidate)
    : null;
  const rawProviderCode =
    error?.Code ?? error?.code ?? error?.name ?? null;
  const providerCode =
    typeof rawProviderCode === "string" &&
    /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(rawProviderCode)
      ? rawProviderCode
      : null;

  if (status === 412 || providerCode === "PreconditionFailed") {
    const diagnostic = new TigrisObjectStorageError(
      "Tigris object already exists and conditional creation was refused.",
      "OBJECT_ALREADY_EXISTS",
      status
    );
    diagnostic.providerCode = providerCode;
    return diagnostic;
  }

  if (status !== null) {
    const authorizationFailure = status === 401 || status === 403;
    const message = authorizationFailure
      ? "Tigris rejected the storage credentials or bucket permissions (HTTP " + status + ")."
      : "Tigris rejected the object-storage request (HTTP " + status + ").";
    const diagnostic = new TigrisObjectStorageError(
      providerCode ? message + " Provider code: " + providerCode + "." : message,
      authorizationFailure
        ? "TIGRIS_AUTHORIZATION_ERROR"
        : "TIGRIS_HTTP_ERROR",
      status
    );
    diagnostic.providerCode = providerCode;
    return diagnostic;
  }

  const diagnostic = new TigrisObjectStorageError(
    "Tigris object-storage request could not be completed.",
    "TIGRIS_REQUEST_ERROR"
  );
  diagnostic.providerCode = providerCode;
  return diagnostic;
}

export class TigrisObjectStorage {
  constructor(options = {}) {
    const endpoint = required(options.endpoint, "Tigris endpoint");
    const endpointUrl = new URL(endpoint);

    if (
      endpointUrl.protocol !== "https:" ||
      endpointUrl.username ||
      endpointUrl.password ||
      endpointUrl.search ||
      endpointUrl.hash
    ) {
      throw new TypeError(
        "Tigris endpoint must be a clean HTTPS URL."
      );
    }

    this.endpoint = endpointUrl;
    this.bucket = required(options.bucket, "Tigris bucket");

    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(this.bucket)) {
      throw new TypeError("Invalid Tigris bucket name.");
    }

    this.region = required(options.region ?? "auto", "Tigris region");
    this.accessKeyId = required(
      options.accessKeyId,
      "Tigris access key ID"
    );
    this.secretAccessKey = required(
      options.secretAccessKey,
      "Tigris secret access key"
    );

    this.maxListPages = options.maxListPages ?? 1000;
    if (
      !Number.isSafeInteger(this.maxListPages) ||
      this.maxListPages < 1 ||
      this.maxListPages > 10000
    ) {
      throw new TypeError(
        "maxListPages must be between 1 and 10000."
      );
    }

    // Tigris is S3-compatible. Let the maintained SDK handle
    // SigV4 canonicalization, host addressing, XML, and retries.
    this.closed = false;
    this.client = options.client ?? new S3Client({
      endpoint: endpointUrl.toString(),
      region: this.region,
      credentials: {
        accessKeyId: this.accessKeyId,
        secretAccessKey: this.secretAccessKey
      },
      maxAttempts: options.maxAttempts ?? 3
    });
  }

  static fromEnvironment(environment = process.env, options = {}) {
    const enabled = String(
      environment.BALABASE_BACKUP_STORAGE_PROVIDER ?? "local"
    ).toLowerCase();

    if (enabled !== "tigris") return null;

    return new TigrisObjectStorage({
      endpoint:
        environment.BALABASE_TIGRIS_ENDPOINT ??
        "https://t3.storage.dev",
      region: environment.BALABASE_TIGRIS_REGION ?? "auto",
      bucket: environment.BALABASE_TIGRIS_BUCKET,
      accessKeyId: environment.BALABASE_TIGRIS_ACCESS_KEY_ID,
      secretAccessKey:
        environment.BALABASE_TIGRIS_SECRET_ACCESS_KEY,
      ...options
    });
  }

  async send(command) {
    if (this.closed) {
      throw new TigrisObjectStorageError(
        "Tigris object storage is closed.",
        "STORAGE_CLOSED"
      );
    }
    try {
      return await this.client.send(command);
    } catch (error) {
      throw toStorageError(error);
    }
  }

  async putObject({
    key,
    body,
    contentType = "application/octet-stream",
    ifAbsent = false
  }) {
    const safeKey = validateObjectKey(key);
    if (typeof ifAbsent !== "boolean") {
      throw new TypeError("ifAbsent must be boolean.");
    }
    if (
      !(
        Buffer.isBuffer(body) ||
        body instanceof Uint8Array ||
        typeof body === "string"
      )
    ) {
      throw new TypeError(
        "Object body must be bytes or a string."
      );
    }

    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
    await this.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: safeKey,
      Body: bytes,
      ContentType: contentType,
      ...(ifAbsent ? { IfNoneMatch: "*" } : {})
    }));

    return {
      success: true,
      key: safeKey,
      sizeBytes: bytes.length,
      sha256: sha256(bytes)
    };
  }

  async getObject({ key }) {
    const safeKey = validateObjectKey(key);
    const result = await this.send(new GetObjectCommand({
      Bucket: this.bucket,
      Key: safeKey
    }));
    const body = await bodyToBuffer(result.Body);

    return {
      key: safeKey,
      body,
      sizeBytes: body.length,
      sha256: sha256(body)
    };
  }

  async headObject({ key }) {
    const safeKey = validateObjectKey(key);
    const result = await this.send(new HeadObjectCommand({
      Bucket: this.bucket,
      Key: safeKey
    }));

    return {
      exists: true,
      key: safeKey,
      etag: result.ETag ?? null
    };
  }

  async deleteObject({ key }) {
    const safeKey = validateObjectKey(key);
    await this.send(new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: safeKey
    }));
    return { success: true, key: safeKey };
  }

  async listObjects({
    prefix = "",
    continuationToken = null,
    maxKeys = 1000
  } = {}) {
    const safePrefix = validatePrefix(prefix);
    if (
      !Number.isSafeInteger(maxKeys) ||
      maxKeys < 1 ||
      maxKeys > 1000
    ) {
      throw new TypeError("maxKeys must be between 1 and 1000.");
    }

    const result = await this.send(new ListObjectsV2Command({
      Bucket: this.bucket,
      Prefix: safePrefix,
      ContinuationToken: continuationToken ?? undefined,
      MaxKeys: maxKeys
    }));

    const objects = (result.Contents ?? []).map(item => {
      if (
        typeof item.Key !== "string" ||
        !Number.isSafeInteger(item.Size) ||
        item.Size < 0
      ) {
        throw new Error(
          "Tigris returned invalid object metadata."
        );
      }
      return {
        key: item.Key,
        lastModified: item.LastModified instanceof Date
          ? item.LastModified.toISOString()
          : null,
        sizeBytes: item.Size
      };
    });

    return {
      objects,
      isTruncated: result.IsTruncated === true,
      nextContinuationToken: result.NextContinuationToken ?? null
    };
  }

  close() {
    if (this.closed) return false;
    this.closed = true;
    this.client.destroy?.();
    return true;
  }

  async listAllObjects({ prefix = "", maxObjects = 10000 } = {}) {
    if (
      !Number.isSafeInteger(maxObjects) ||
      maxObjects < 1 ||
      maxObjects > 1000000
    ) {
      throw new TypeError(
        "maxObjects must be between 1 and 1000000."
      );
    }

    const objects = [];
    let continuationToken = null;

    for (let page = 0; page < this.maxListPages; page++) {
      const result = await this.listObjects({
        prefix,
        continuationToken
      });

      objects.push(...result.objects);
      if (objects.length > maxObjects) {
        throw new Error(
          "Tigris listing exceeded the configured object safety limit."
        );
      }
      if (!result.isTruncated) return objects;
      if (
        !result.nextContinuationToken ||
        result.nextContinuationToken === continuationToken
      ) {
        throw new Error(
          "Tigris returned an invalid or repeated continuation token."
        );
      }
      continuationToken = result.nextContinuationToken;
    }

    throw new Error(
      "Tigris listing exceeded the configured page safety limit."
    );
  }
}
