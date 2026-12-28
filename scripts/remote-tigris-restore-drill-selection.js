/*
 * BALABASE REMOTE RESTORE DRILL MANIFEST SELECTION
 * Pure validation shared by the live drill and offline regression tests.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash } from "node:crypto";

export const REQUIRED_RESTORE_TARGETS = Object.freeze({
  core: ["database_collections", "database_records"],
  users: ["users"],
  sessions: ["sessions"],
  projects: ["projects", "project_members"],
  "file-metadata": ["stored_files"],
  "file-quotas": ["project_file_quotas", "project_file_usage", "owner_file_quotas", "file_upload_reservations"],
  "migration-audit": ["database_shard_migration_recovery_audit"]
});

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/i;

function validateManifest(item, bytes, objectSha256) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 5 * 1024 * 1024) return null;
  const actualSha256 = digest(bytes);
  if (objectSha256 !== actualSha256) return null;

  let manifest;
  try { manifest = JSON.parse(bytes.toString("utf8")); } catch { return null; }
  if (!manifest || manifest.version !== 1 || !UUID.test(manifest.backupSetId ?? "") ||
      item.key !== "backup-sets/" + manifest.backupSetId + "/manifest.json" ||
      !Number.isFinite(Date.parse(manifest.createdAt)) ||
      manifest.consistency?.mode !== "sequential-coordinated" ||
      manifest.consistency.atomicSnapshot !== false ||
      !Array.isArray(manifest.targets) ||
      manifest.targets.length !== Object.keys(REQUIRED_RESTORE_TARGETS).length) return null;

  const byTarget = new Map();
  for (const target of manifest.targets) {
    if (!target || !Object.hasOwn(REQUIRED_RESTORE_TARGETS, target.targetId) ||
        byTarget.has(target.targetId) ||
        target.key !== "database/" + target.targetId + "/" + target.key?.split("/").at(-1) ||
        !new RegExp("^database/" + target.targetId + "/[A-Za-z0-9._-]+\\.sqlite$").test(target.key) ||
        !HASH.test(target.sha256 ?? "")) return null;
    byTarget.set(target.targetId, target);
  }
  if (Object.keys(REQUIRED_RESTORE_TARGETS).some(id => !byTarget.has(id))) return null;

  // A legacy backup may still be fully restorable even if it predates the
  // committed-write watermark. Keep restore verification separate from RPO
  // proof: a missing watermark must be reported, never inferred as measured.
  const coreWatermark = byTarget.get("core")?.recoveryWatermark ?? null;
  if (coreWatermark !== null && (
      coreWatermark.version !== 1 ||
      !Number.isSafeInteger(coreWatermark.sequence) || coreWatermark.sequence < 0 ||
      (coreWatermark.lastTransactionId !== null && typeof coreWatermark.lastTransactionId !== "string") ||
      (coreWatermark.committedAt !== null && !Number.isFinite(Date.parse(coreWatermark.committedAt))) ||
      (coreWatermark.sequence === 0 && (coreWatermark.lastTransactionId !== null || coreWatermark.committedAt !== null)) ||
      (coreWatermark.sequence > 0 && (!coreWatermark.lastTransactionId || !Number.isFinite(Date.parse(coreWatermark.committedAt))))
  )) return null;

  const metadata = byTarget.get("file-metadata");
  const snapshot = manifest.fileSnapshot;
  if (!snapshot || !UUID.test(snapshot.snapshotId ?? "") ||
      snapshot.databaseBackupKey !== metadata.key ||
      snapshot.databaseBackupSha256 !== metadata.sha256 ||
      snapshot.manifestKey !== "file-snapshots/" + snapshot.snapshotId + "/snapshot-manifest.json" ||
      !HASH.test(snapshot.manifestSha256 ?? "") ||
      !Number.isSafeInteger(snapshot.fileCount) || snapshot.fileCount < 0 ||
      !Number.isSafeInteger(snapshot.totalBytes) || snapshot.totalBytes < 0) return null;

  return {
    key: item.key,
    manifest,
    sha256: actualSha256,
    byTarget,
    coreRecoveryWatermark: coreWatermark,
    trueCommittedWriteRpoEvidenceAvailable: coreWatermark !== null
  };
}

export async function selectLatestBackupSet({ listings, getObject }) {
  if (!Array.isArray(listings) || typeof getObject !== "function") {
    throw new TypeError("Backup listings and an object reader are required.");
  }
  const candidates = listings.filter(item =>
    typeof item?.key === "string" &&
    Number.isSafeInteger(item.sizeBytes) && item.sizeBytes > 0 && item.sizeBytes <= 5 * 1024 * 1024 &&
    /^backup-sets\/[0-9a-f-]{36}\/manifest\.json$/i.test(item.key)
  );
  const valid = [];
  for (const item of candidates) {
    const object = await getObject({ key: item.key });
    const bytes = Buffer.from(object?.body ?? []);
    const selected = validateManifest(item, bytes, object?.sha256);
    if (selected) valid.push(selected);
  }
  valid.sort((a, b) => Date.parse(b.manifest.createdAt) - Date.parse(a.manifest.createdAt));
  if (valid.length === 0) throw new Error("No structurally valid seven-target backup-set manifest was found.");
  // Prefer a watermark-bearing backup when timestamps tie, but never reject a
  // valid legacy set solely because it cannot support committed-write RPO proof.
  valid.sort((a, b) =>
    Number(b.trueCommittedWriteRpoEvidenceAvailable) - Number(a.trueCommittedWriteRpoEvidenceAvailable) ||
    Date.parse(b.manifest.createdAt) - Date.parse(a.manifest.createdAt)
  );
  return valid[0];
}
