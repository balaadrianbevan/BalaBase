/*
 * BALABASE ISOLATED TIGRIS REMOTE RESTORE DRILL
 * Read-only remote access; restores only into a temporary GitHub runner workspace.
 * No staging API calls, cutover, object writes, or remote deletes.
 * FOR THE GLORY OF YAHUAH
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TigrisObjectStorage } from "../src/storage/tigris-object-storage.js";
import { TigrisRemoteRestoreService } from "../src/storage/tigris-remote-restore-service.js";

import { REQUIRED_RESTORE_TARGETS, selectLatestBackupSet } from "./remote-tigris-restore-drill-selection.js";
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
  const selected = await selectLatestBackupSet({
    listings,
    getObject: options => storage.getObject(options)
  });
  const { manifest, byTarget } = selected;
  const metadata = byTarget.get("file-metadata");
  const snapshot = manifest.fileSnapshot;

  const root = mkdtempSync(join(tmpdir(), "balabase-real-tigris-restore-"));
  const databaseDirectory = join(root, "databases");
  const fileParent = join(root, "file-output");
  mkdirSync(databaseDirectory, { mode: 0o700 });
  mkdirSync(fileParent, { mode: 0o700 });
  const databaseResults = {};
  let fileResult;
  try {
    for (const [id, requiredTables] of Object.entries(REQUIRED_RESTORE_TARGETS)) {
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
        fileResult.databaseBackupSha256 !== metadata.sha256 ||
        fileResult.fileCount !== snapshot.fileCount ||
        fileResult.totalBytes !== snapshot.totalBytes) {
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
        "The backup-set manifest checksum is not an independent signature or external trust root." ,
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
