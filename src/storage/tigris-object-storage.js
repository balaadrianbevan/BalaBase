/*
 * BALABASE TIGRIS S3-COMPATIBLE OBJECT STORAGE
 * Version: 1.1.1
 * S3 Signature V4 with bounded object listing and pagination.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, createHmac } from "node:crypto";
const sha256 = value => createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const XML_NAMED_ENTITIES = Object.freeze({
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'"
});
const xmlDecode = value => value.replace(
  /&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g,
  entity => {
    if (Object.hasOwn(XML_NAMED_ENTITIES, entity)) return XML_NAMED_ENTITIES[entity];
    const codePoint = entity[2] === "x"
      ? Number.parseInt(entity.slice(3, -1), 16)
      : Number.parseInt(entity.slice(2, -1), 10);
    const validXmlCodePoint = codePoint === 0x9 || codePoint === 0xA || codePoint === 0xD ||
      (codePoint >= 0x20 && codePoint <= 0xD7FF) ||
      (codePoint >= 0xE000 && codePoint <= 0xFFFD) ||
      (codePoint >= 0x10000 && codePoint <= 0x10FFFF);
    return validXmlCodePoint ? String.fromCodePoint(codePoint) : entity;
  }
);

function required(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " is required.");
  return value.trim();
}
function canonicalQuery(url) {
  return [...url.searchParams.entries()]
    .map(([key, value]) => [encode(key), encode(value)])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
    .map(([key, value]) => key + "=" + value).join("&");
}
function readTag(xml, tag) {
  const open = "<" + tag + ">", close = "</" + tag + ">";
  const start = xml.indexOf(open);
  if (start < 0) return null;
  const end = xml.indexOf(close, start + open.length);
  return end < 0 ? null : xmlDecode(xml.slice(start + open.length, end));
}
function parseListXml(xml) {
  if (typeof xml !== "string" || !xml.includes("<ListBucketResult")) throw new Error("Tigris returned an invalid object-list response.");
  const objects = xml.split("<Contents>").slice(1).map(section => {
    const part = section.split("</Contents>")[0] ?? "";
    const key = readTag(part, "Key");
    const lastModified = readTag(part, "LastModified");
    const rawSize = readTag(part, "Size");
    const sizeBytes = rawSize === null ? null : Number(rawSize);
    if (!key || (sizeBytes !== null && (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0))) throw new Error("Tigris returned invalid object metadata.");
    return { key, lastModified, sizeBytes };
  });
  const isTruncated = readTag(xml, "IsTruncated") === "true";
  const nextContinuationToken = readTag(xml, "NextContinuationToken");
  if (isTruncated && !nextContinuationToken) throw new Error("Tigris object listing is truncated without a continuation token.");
  return { objects, isTruncated, nextContinuationToken };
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
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new TypeError("Tigris endpoint must be a clean HTTPS URL.");
    this.endpoint = url;
    this.bucket = required(options.bucket, "Tigris bucket");
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(this.bucket)) throw new TypeError("Invalid Tigris bucket name.");
    this.region = required(options.region ?? "auto", "Tigris region");
    this.accessKeyId = required(options.accessKeyId, "Tigris access key ID");
    this.secretAccessKey = required(options.secretAccessKey, "Tigris secret access key");
    this.fetch = options.fetch ?? globalThis.fetch;
    if (typeof this.fetch !== "function") throw new TypeError("A Fetch implementation is required.");
    this.clock = options.clock ?? (() => new Date());
    this.maxListPages = options.maxListPages ?? 1000;
    if (!Number.isSafeInteger(this.maxListPages) || this.maxListPages < 1 || this.maxListPages > 10000) throw new TypeError("maxListPages must be between 1 and 10000.");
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
    if (safeKey.startsWith("/") || safeKey.split("/").some(part => !part || part === "." || part === "..")) throw new TypeError("Object key must be a relative path without traversal segments.");
    const path = "/" + encode(this.bucket) + "/" + safeKey.split("/").map(encode).join("/");
    const url = new URL(this.endpoint.toString());
    url.pathname = (url.pathname.replace(/\/$/, "") + path).replace(/\/+/g, "/");
    return url;
  }
  async request(method, key, body = null, contentType = "application/octet-stream", query = {}) {
    const url = key === null ? new URL(this.endpoint.toString()) : this.objectUrl(key);
    if (key === null) url.pathname = (url.pathname.replace(/\/$/, "") + "/" + encode(this.bucket)).replace(/\/+/g, "/");
    for (const [name, value] of Object.entries(query)) if (value !== null && value !== undefined) url.searchParams.set(name, String(value));
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Invalid signing clock.");
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const date = amzDate.slice(0, 8);
    const payloadHash = sha256(body ?? "");
    const headers = { host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    if (method === "PUT") headers["content-type"] = contentType;
    const signedHeaders = Object.keys(headers).sort().join(";");
    const canonicalHeaders = Object.keys(headers).sort().map(k => k + ":" + String(headers[k]).trim() + "\n").join("");
    const canonicalRequest = [method, url.pathname, canonicalQuery(url), canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const scope = date + "/" + this.region + "/s3/aws4_request";
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");
    const kDate = hmac("AWS4" + this.secretAccessKey, date);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, "s3");
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
    headers.authorization = "AWS4-HMAC-SHA256 Credential=" + this.accessKeyId + "/" + scope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;
    let response;
    try { response = await this.fetch(url, { method, headers, body: method === "PUT" ? body : undefined, redirect: "error" }); }
    catch { throw new TigrisObjectStorageError("Tigris request could not be completed.", "TIGRIS_NETWORK_ERROR"); }
    if (!response.ok) throw new TigrisObjectStorageError("Tigris rejected the object-storage request (HTTP " + response.status + ").", "TIGRIS_HTTP_ERROR", response.status);
    return response;
  }
  async putObject({ key, body, contentType = "application/octet-stream" }) {
    if (!(Buffer.isBuffer(body) || body instanceof Uint8Array || typeof body === "string")) throw new TypeError("Object body must be bytes or a string.");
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
  async listObjects({ prefix = "", continuationToken = null, maxKeys = 1000 } = {}) {
    if (typeof prefix !== "string" || (prefix && (prefix.startsWith("/") || prefix.split("/").some(part => part === "..")))) throw new TypeError("Object prefix is invalid.");
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1 || maxKeys > 1000) throw new TypeError("maxKeys must be between 1 and 1000.");
    const response = await this.request("GET", null, null, "application/octet-stream", { "list-type": "2", prefix, "max-keys": maxKeys, "continuation-token": continuationToken });
    return parseListXml(await response.text());
  }
  async listAllObjects({ prefix = "", maxObjects = 10000 } = {}) {
    if (!Number.isSafeInteger(maxObjects) || maxObjects < 1 || maxObjects > 1000000) throw new TypeError("maxObjects must be between 1 and 1000000.");
    const objects = [];
    let continuationToken = null;
    for (let page = 0; page < this.maxListPages; page++) {
      const result = await this.listObjects({ prefix, continuationToken });
      objects.push(...result.objects);
      if (objects.length > maxObjects) throw new Error("Tigris listing exceeded the configured object safety limit.");
      if (!result.isTruncated) return objects;
      if (result.nextContinuationToken === continuationToken) throw new Error("Tigris returned a repeated continuation token.");
      continuationToken = result.nextContinuationToken;
    }
    throw new Error("Tigris listing exceeded the configured page safety limit.");
  }
}
