/*
 * BALABASE ISOLATED TIGRIS REMOTE RESTORE DRILL
 * Read-only remote access; restores only into a temporary GitHub runner workspace.
 * No staging API calls, cutover, object writes, or remote deletes.
 * FOR THE GLORY OF YAHUAH
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TigrisObjectStorage } from "../src/storage/tigris-object-storage.js";
import { TigrisRemoteRestoreService } from "../src/storage/tigris-remote-restore-service.js";

const REQUIRED_TARGETS = Object.freeze({
  core: ["database_collections", "database_records"],
  users: ["users"],
  sessions: ["sessions"],
  projects: ["projects", "project_members"],
  "file-metadata": ["stored_files"],
  "file-quotas": ["project_file_quotas", "project_file_usage", "owner_file_quotas", "file_upload_reservations"],
  "migration-audit": ["database_shard_migration_recovery_audit"]
});
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const required = (name) => {
  const value = process.env[name];
  if (typeof value !== "string" || !value.trim()) throw new Error("Missing required GitHub Actions secret: " + name);
  return value.trim();
};
const now = () => performance.now();

async function main() {
  const accessKeyId = required("BALABASE_RESTORE_TIGRIS_ACCESS_KEY_ID");
  const secretAccessKey = required("BALABASE_RESTORE_TIGRIS_SECRET_ACCESS_KEY");
  const storage = new TigrisObjectStorage({
    endpoint: "https://t3.storage.dev",
    region: "auto",
    bucket: "balabase-phase1-backups",
    accessKeyId,
    secretAccessKey,
    maxAttempts: 3,
    maxListPages: 20
  });
  const restore = new TigrisRemoteRestoreService({ objectStorage: storage });
  const startedAt = new Date();
  const startedClock = now();
  const listings = await storage.listAllObjects({ prefix: "backup-sets/", maxObjects: 5000 });
  const candidates = listings.filter(item =>
    /^backup-sets\/[0-9a-f-]{36}\/manifest\.json$/i.test(item.key)
  );
  if (candidates.length === 0) throw new Error("No backup-set manifests were found in the configured bucket.");
  const verifiedCandidates = [];
  for (const item of candidates) {
    const object = await storage.getObject({ key: item.key });
    const bytes = Buffer.from(object.body);
    const digest = sha256(bytes);
    if (object.sha256 !== digest || bytes.length === 0 || bytes.length > 5 * 1024 * 1024) continue;
    let manifest;
    try { manifest = JSON.parse(bytes.toString("utf8")); } catch { continue; }
    if (manifest?.version !== 1 ||
        item.key !== "backup-sets/" + manifest.backupSetId + "/manifest.json" ||
        !Number.isFinite(Date.parse(manifest.createdAt)) ||
        manifest.consistency?.mode !== "sequential-coordinated" ||
        manifest.consistency.atomicSnapshot !== false ||
        !Array.isArray(manifest.targets) ||
        manifest.targets.length !== Object.keys(REQUIRED_TARGETS).length ||
        !manifest.fileSnapshot) continue;
    verifiedCandidates.push({ key: item.key, bytes, manifest, sha256: digest });
  }
  if (verifiedCandidates.length === 0) throw new Error("No structurally valid seven-target backup-set manifest was found.");
  verifiedCandidates.sort((a, b) => Date.parse(b.manifest.createdAt) - Date.parse(a.manifest.createdAt));
  const selected = verifiedCandidates[0];
  const { manifest } = selected;
  const byTarget = new Map();
  for (const item of manifest.targets) {
    if (!item || !Object.hasOwn(REQUIRED_TARGETS, item.targetId) || byTarget.has(item.targetId) ||
        typeof item.key !== "string" ||
        !new RegExp("^database/" + item.targetId + "/[A-Za-z0-9._-]+\\.sqlite$").test(item.key) ||
        !/^[a-f0-9]{64}$/i.test(item.sha256 ?? "")) {
      throw new Error("Selected backup-set manifest has an invalid or duplicate database target.");
    }
    byTarget.set(item.targetId, item);
  }
  for (const id of Object.keys(REQUIRED_TARGETS)) {
    if (!byTarget.has(id)) throw new Error("Selected backup set is missing target: " + id);
  }
  const metadata = byTarget.get("file-metadata");
  const snapshot = manifest.fileSnapshot;
  if (!/^[0-9a-f-]{36}$/i.test(snapshot.snapshotId ?? "") ||
      snapshot.databaseBackupKey !== metadata.key ||
      snapshot.databaseBackupSha256 !== metadata.sha256 ||
      snapshot.manifestKey !== "file-snapshots/" + snapshot.snapshotId + "/snapshot-manifest.json" ||
      !/^[a-f0-9]{64}$/i.test(snapshot.manifestSha256 ?? "")) {
    throw new Error("Selected file snapshot is not paired to its file-metadata database backup.");
  }

  const root = mkdtempSync(join(tmpdir(), "balabase-real-tigris-restore-"));
  const databaseDirectory = join(root, "databases");
  const fileParent = join(root, "file-output");
  mkdirSync(databaseDirectory, { mode: 0o700 });
  mkdirSync(fileParent, { mode: 0o700 });
  const databaseResults = {};
  let fileResult;
  try {
    for (const [id, requiredTables] of Object.entries(REQUIRED_TARGETS)) {
      const entry = byTarget.get(id);
      const result = await restore.restoreDatabase({
        key: entry.key,
        expectedSha256: entry.sha256,
        destinationPath: join(databaseDirectory, id + ".sqlite"),
        requiredTables
      });
      if (!result.success || !result.isolated || result.integrityCheck !== true ||
          result.requiredTablesPresent !== true || result.foreignKeyErrors !== 0) {
        throw new Error("Restored database verification failed for " + id + ".");
      }
      databaseResults[id] = {
        key: entry.key,
        sha256: result.sha256,
        sizeBytes: result.sizeBytes,
        integrityCheck: result.integrityCheck,
        requiredTablesPresent: result.requiredTablesPresent,
        foreignKeyErrors: result.foreignKeyErrors
      };
    }
    fileResult = await restore.restoreFileSnapshot({
      snapshotId: snapshot.snapshotId,
      databaseBackupKey: metadata.key,
      databaseBackupSha256: metadata.sha256,
      expectedManifestSha256: snapshot.manifestSha256,
      destinationPath: join(fileParent, "files")
    });
    if (!fileResult.success || !fileResult.verified || !fileResult.isolated ||
        fileResult.databaseBackupKey !== metadata.key ||
        fileResult.databaseBackupSha256 !== metadata.sha256) {
      throw new Error("Paired file snapshot restore verification failed.");
    }
    const completedAt = new Date();
    const report = {
      schemaVersion: 1,
      drill: "isolated-real-tigris-download-and-restore-verification",
      success: true,
      isolated: true,
      cutoverPerformed: false,
      liveStagingModified: false,
      remoteOperations: ["ListObjectsV2", "GetObject"],
      backupSet: {
        id: manifest.backupSetId,
        manifestKey: selected.key,
        manifestSha256: selected.sha256,
        createdAt: manifest.createdAt,
        consistency: manifest.consistency
      },
      databaseTargets: databaseResults,
      files: {
        snapshotId: fileResult.snapshotId,
        fileCount: fileResult.fileCount,
        totalBytes: fileResult.totalBytes,
        verified: fileResult.verified
      },
      measured: {
        startedAt: startedAt.toISOString(),
        completedAt: completedAt.toISOString(),
        downloadAndVerificationSeconds: Number(((now() - startedClock) / 1000).toFixed(3)),
        backupAgeAtStartSeconds: Math.max(0, Math.round((startedAt.getTime() - Date.parse(manifest.createdAt)) / 1000))
      },
      limitations: [
        "Databases are backed up sequentially, not as one atomic cross-database snapshot.",
        "This drill verifies real remote downloads and isolated SQLite/file integrity only.",
        "It does not start the restored BalaBase service, measure service RTO, prove durable hosting storage, or authorize cutover."
      ]
    };
    writeFileSync("balabase-remote-restore-drill-report.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => {
  process.stderr.write("Remote restore drill failed: " + (error instanceof Error ? error.message : "Unknown error") + "\n");
  process.exitCode = 1;
});
