/*
 * BALABASE LOCAL FILE-OBJECT SOURCE VERIFIER
 * Read-only integrity inventory for the SQLite -> PostgreSQL migration.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

const STORED_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.bin$/i;
const isInside = (root, candidate) => {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
};
async function hashFile(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
export async function verifyLocalFileObjects({ metadataRows, storagePath } = {}) {
  if (!Array.isArray(metadataRows)) throw new TypeError("metadataRows must be an array.");
  if (typeof storagePath !== "string" || !storagePath.trim()) throw new TypeError("A valid local file storage path is required.");
  const rows = [...metadataRows].sort((a,b) => String(a.id).localeCompare(String(b.id)));
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id || typeof row.stored_name !== "string" || !STORED_NAME.test(row.stored_name))
      throw new Error("Stored-file metadata contains an invalid ID or internal object filename.");
    if (ids.has(row.id)) throw new Error("Stored-file metadata contains duplicate file IDs.");
    ids.add(row.id);
    if (!Number.isSafeInteger(Number(row.size)) || Number(row.size) < 1)
      throw new Error("Stored-file metadata contains an invalid object size for " + row.id + ".");
  }
  if (rows.length === 0) return {count:0,totalBytes:0,manifestSha256:createHash("sha256").update("[]").digest("hex"),files:[]};
  const root = await realpath(resolve(storagePath));
  const files = [];
  let totalBytes = 0;
  for (const row of rows) {
    const candidate = join(root,row.stored_name);
    const before = await lstat(candidate);
    if (!before.isFile() || before.isSymbolicLink()) throw new Error("Stored file object is not a regular local file: " + row.id + ".");
    const actualPath = await realpath(candidate);
    if (!isInside(root,actualPath) || actualPath === root) throw new Error("Stored file object resolves outside the configured storage directory: " + row.id + ".");
    if (before.size !== Number(row.size)) throw new Error("Stored file object size does not match metadata for " + row.id + ".");
    const sha256 = await hashFile(actualPath);
    const after = await lstat(actualPath);
    if (!after.isFile() || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ino !== before.ino)
      throw new Error("Stored file object changed while it was being verified: " + row.id + ".");
    totalBytes += after.size;
    if (!Number.isSafeInteger(totalBytes)) throw new Error("Total stored-file byte count exceeds the safe integer range.");
    files.push({id:row.id,storedName:row.stored_name,sizeBytes:after.size,sha256});
  }
  return {count:files.length,totalBytes,manifestSha256:createHash("sha256").update(JSON.stringify(files)).digest("hex"),files};
}
