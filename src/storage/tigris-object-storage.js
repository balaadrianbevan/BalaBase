/*
 * BALABASE TIGRIS S3-COMPATIBLE OBJECT STORAGE
 * Version: 1.0.0
 * Uses AWS Signature Version 4 with Node.js built-ins.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, createHmac } from "node:crypto";

const sha256 = value => createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " is required.");
  return value.trim();
}

export class TigrisObjectStorageError extends Error {
  constructor(message, code = "TIGRIS_STORAGE_ERROR", status = null) {
    super(message); this.name = "TigrisObjectStorageError"; this.code = code; this.status = status;
  }
}

export class TigrisObjectStorage {
  constructor(options = {}) {
    const endpoint = required(options.endpoint, "Tigris endpoint");
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
      throw new TypeError("Tigris endpoint must be a clean HTTPS URL.");
    }
    this.endpoint = url;
    this.bucket = required(options.bucket, "Tigris bucket");
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(this.bucket)) throw new TypeError("Invalid Tigris bucket name.");
    this.region = required(options.region ?? "auto", "Tigris region");
    this.accessKeyId = required(options.accessKeyId, "Tigris access key ID");
    this.secretAccessKey = required(options.secretAccessKey, "Tigris secret access key");
    this.fetch = options.fetch ?? globalThis.fetch;
    if (typeof this.fetch !== "function") throw new TypeError("A Fetch implementation is required.");
    this.clock = options.clock ?? (() => new Date());
  }

  static fromEnvironment(environment = process.env, options = {}) {
    const enabled = String(environment.BALABASE_BACKUP_STORAGE_PROVIDER ?? "local").toLowerCase();
    if (enabled !== "tigris") return null;
    return new TigrisObjectStorage({
      endpoint: environment.BALABASE_TIGRIS_ENDPOINT ?? "https://t3.storage.dev",
      region: environment.BALABASE_TIGRIS_REGION ?? "auto",
      bucket: environment.BALABASE_TIGRIS_BUCKET,
      accessKeyId: environment.BALABASE_TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: environment.BALABASE_TIGRIS_SECRET_ACCESS_KEY,
      ...options
    });
  }

  objectUrl(key) {
    const safeKey = required(key, "Object key");
    if (safeKey.startsWith("/") || safeKey.split("/").some(part => !part || part === "." || part === "..")) {
      throw new TypeError("Object key must be a relative path without traversal segments.");
    }
    const path = "/" + encode(this.bucket) + "/" + safeKey.split("/").map(encode).join("/");
    const url = new URL(this.endpoint.toString());
    url.pathname = (url.pathname.replace(/\/$/, "") + path).replace(/\/+/g, "/");
    return url;
  }

  async request(method, key, body = null, contentType = "application/octet-stream") {
    const url = this.objectUrl(key);
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Invalid signing clock.");
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const date = amzDate.slice(0, 8);
    const payloadHash = sha256(body ?? "");
    const headers = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate
    };
    if (method === "PUT") headers["content-type"] = contentType;
    const signedHeaders = Object.keys(headers).sort().join(";");
    const canonicalHeaders = Object.keys(headers).sort().map(k => k + ":" + String(headers[k]).trim() + "\n").join("");
    const canonicalRequest = [method, url.pathname, "", canonicalHeaders + signedHeaders, payloadHash].join("\n");
    const scope = date + "/" + this.region + "/s3/aws4_request";
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
    const kDate = hmac("AWS4" + this.secretAccessKey, date);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, "s3");
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
    headers.authorization = "AWS4-HMAC-SHA256 Credential=" + this.accessKeyId + "/" + scope +
      ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;

    let response;
    try {
      response = await this.fetch(url, { method, headers, body: method === "PUT" ? body : undefined, redirect: "error" });
    } catch (error) {
      throw new TigrisObjectStorageError("Tigris request could not be completed.", "TIGRIS_NETWORK_ERROR");
    }
    if (!response.ok) {
      throw new TigrisObjectStorageError("Tigris rejected the object-storage request (HTTP " + response.status + ").",
        "TIGRIS_HTTP_ERROR", response.status);
    }
    return response;
  }

  async putObject({ key, body, contentType = "application/octet-stream" }) {
    if (!(Buffer.isBuffer(body) || body instanceof Uint8Array || typeof body === "string")) {
      throw new TypeError("Object body must be bytes or a string.");
    }
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
    await this.request("PUT", key, bytes, contentType);
    return { success: true, key, sizeBytes: bytes.length, sha256: sha256(bytes) };
  }

  async getObject({ key }) {
    const response = await this.request("GET", key);
    const body = Buffer.from(await response.arrayBuffer());
    return { key, body, sizeBytes: body.length, sha256: sha256(body) };
  }

  async headObject({ key }) {
    const response = await this.request("HEAD", key);
    return { exists: true, key, etag: response.headers.get("etag") ?? null };
  }

  async deleteObject({ key }) {
    await this.request("DELETE", key);
    return { success: true, key };
  }
}
