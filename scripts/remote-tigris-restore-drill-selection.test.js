import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { selectLatestBackupSet, REQUIRED_RESTORE_TARGETS } from "./remote-tigris-restore-drill-selection.js";

const sha256 = value => createHash("sha256").update(value).digest("hex");
function makeSet({ createdAt = "2026-12-28T00:00:00.000Z", breakPairing = false, omitTarget = null } = {}) {
  const backupSetId = randomUUID();
  const targets = Object.keys(REQUIRED_RESTORE_TARGETS)
    .filter(id => id !== omitTarget)
    .map(id => ({
      targetId: id, key: "database/" + id + "/backup.sqlite", sha256: sha256(id),
      ...(id === "core" ? { recoveryWatermark: {
        version: 1, sequence: 7, lastTransactionId: "tx-core-7",
        committedAt: "2026-12-28T10:00:00.000Z"
      } } : {})
    }));
  const metadata = targets.find(item => item.targetId === "file-metadata");
  const snapshotId = randomUUID();
  const manifest = {
    version: 1,
    backupSetId,
    createdAt,
    consistency: { mode: "sequential-coordinated", atomicSnapshot: false },
    targets,
    fileSnapshot: {
      snapshotId,
      manifestKey: "file-snapshots/" + snapshotId + "/snapshot-manifest.json",
      manifestSha256: sha256("file-manifest"),
      databaseBackupKey: breakPairing ? "database/file-metadata/wrong.sqlite" : metadata?.key,
      databaseBackupSha256: metadata?.sha256,
      fileCount: 1,
      totalBytes: 12
    }
  };
  const bytes = Buffer.from(JSON.stringify(manifest));
  return {
    key: "backup-sets/" + backupSetId + "/manifest.json",
    sizeBytes: bytes.length,
    object: { body: bytes, sha256: sha256(bytes) },
    manifest
  };
}

async function run() {
  const older = makeSet({ createdAt: "2026-12-27T00:00:00.000Z" });
  const newer = makeSet({ createdAt: "2026-12-28T00:00:00.000Z" });
  const objects = new Map([[older.key, older.object], [newer.key, newer.object]]);
  const selected = await selectLatestBackupSet({
    listings: [{ key: older.key, sizeBytes: older.sizeBytes }, { key: newer.key, sizeBytes: newer.sizeBytes }],
    getObject: async ({ key }) => objects.get(key)
  });
  assert.equal(selected.key, newer.key, "selects the newest valid seven-target set");
  assert.equal(selected.byTarget.size, 7);
  assert.equal(selected.manifest.fileSnapshot.databaseBackupKey, selected.byTarget.get("file-metadata").key);

  const missing = makeSet({ omitTarget: "sessions" });
  const fallback = await selectLatestBackupSet({
    listings: [{ key: older.key, sizeBytes: older.sizeBytes }, { key: missing.key, sizeBytes: missing.sizeBytes }],
    getObject: async ({ key }) => key === older.key ? older.object : missing.object
  });
  assert.equal(fallback.key, older.key, "ignores a manifest missing a required target");

  const missingWatermark = makeSet();
  delete missingWatermark.manifest.targets.find(item => item.targetId === "core").recoveryWatermark;
  const missingWatermarkBytes = Buffer.from(JSON.stringify(missingWatermark.manifest));
  missingWatermark.sizeBytes = missingWatermarkBytes.length;
  missingWatermark.object = { body: missingWatermarkBytes, sha256: sha256(missingWatermarkBytes) };
  const legacySelection = await selectLatestBackupSet({
    listings: [{ key: missingWatermark.key, sizeBytes: missingWatermark.sizeBytes }],
    getObject: async () => missingWatermark.object
  });
  assert.equal(legacySelection.key, missingWatermark.key,
    "allows a structurally valid legacy backup to be restored");
  assert.equal(legacySelection.coreRecoveryWatermark, null);
  assert.equal(legacySelection.trueCommittedWriteRpoEvidenceAvailable, false,
    "does not claim committed-write RPO evidence when the watermark is absent");


  const mismatched = makeSet({ breakPairing: true });
  await assert.rejects(
    () => selectLatestBackupSet({
      listings: [{ key: mismatched.key, sizeBytes: mismatched.sizeBytes }],
      getObject: async () => mismatched.object
    }),
    /No structurally valid seven-target backup-set manifest/
  );

  await assert.rejects(
    () => selectLatestBackupSet({ listings: [{ key: older.key, sizeBytes: older.sizeBytes }], getObject: async () => ({ body: older.object.body, sha256: "0".repeat(64) }) }),
    /No structurally valid seven-target backup-set manifest/
  );
  process.stdout.write("PASS: remote restore drill manifest selection tests\n");
}

run().catch(error => {
  process.stderr.write((error.stack || error.message) + "\n");
  process.exitCode = 1;
});
