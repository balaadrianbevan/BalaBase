import process from "node:process";

const PROTECTED_API_PROBES = Object.freeze([
  { path: "/api/auth/me", label: "authentication current-user endpoint" },
  { path: "/api/projects", label: "project API" },
  {
    path: "/api/database/projects/smoke-check/collections",
    label: "database API"
  },
  {
    path: "/api/storage/projects/smoke-check/files",
    label: "file-storage API"
  },
  {
    path: "/api/realtime/projects/smoke-check/events",
    label: "realtime API"
  },
  {
    path: "/api/ai/projects/smoke-check/usage",
    label: "BalaAI usage API"
  },
  {
    path: "/api/functions/projects/smoke-check/jobs",
    label: "function-job API"
  }
]);

const DEFAULT_DEPLOYMENT_WAIT_ATTEMPTS = 60;
const DEFAULT_DEPLOYMENT_WAIT_INTERVAL_MS = 10000;

export function validateSmokeTarget(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("BALABASE_SMOKE_BASE_URL must be configured.");
  }

  const url = new URL(value);
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);

  if (url.protocol !== "https:" && !(localHost && url.protocol === "http:")) {
    throw new TypeError("Smoke checks require HTTPS except for localhost development targets.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError("Smoke target must not contain credentials, query parameters, or fragments.");
  }

  return url.origin;
}

export function validateExpectedCommit(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{40}$/i.test(value)) {
    throw new TypeError("BALABASE_EXPECTED_COMMIT must be a full 40-character Git commit SHA.");
  }

  return value.toLowerCase();
}

export async function runHealthSmokeCheck(
  baseUrl,
  fetchImplementation = fetch,
  expectedCommit
) {
  const origin = validateSmokeTarget(baseUrl);
  const response = await fetchImplementation(`${origin}/health`, {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
    credentials: "omit"
  });

  if (response.status !== 200) {
    throw new Error(`Health endpoint returned HTTP ${response.status}; expected 200.`);
  }

  const payload = await response.json();

  if (
    payload?.success !== true ||
    payload?.service !== "BalaBase" ||
    payload?.status !== "operational"
  ) {
    throw new Error("Health endpoint did not report a fully operational BalaBase service.");
  }

  let deployedCommitSha = null;

  if (expectedCommit !== undefined) {
    const expected = validateExpectedCommit(expectedCommit);
    const actual = payload?.deployment?.commitSha;

    if (typeof actual !== "string" || !/^[0-9a-f]{40}$/i.test(actual)) {
      throw new Error("Health endpoint did not provide a valid deployed commit SHA.");
    }

    deployedCommitSha = actual.toLowerCase();

    if (deployedCommitSha !== expected) {
      throw new Error(
        `Deployed commit ${deployedCommitSha} does not match expected commit ${expected}.`
      );
    }
  }

  return Object.freeze({
    passed: true,
    origin,
    status: response.status,
    service: payload.service,
    health: payload.status,
    ...(deployedCommitSha ? { deployedCommitSha } : {})
  });
}

export async function waitForDeploymentSmokeCheck(
  baseUrl,
  expectedCommit,
  {
    fetchImplementation = fetch,
    attempts = DEFAULT_DEPLOYMENT_WAIT_ATTEMPTS,
    intervalMs = DEFAULT_DEPLOYMENT_WAIT_INTERVAL_MS,
    sleepImplementation = (duration) =>
      new Promise((resolve) => setTimeout(resolve, duration))
  } = {}
) {
  const origin = validateSmokeTarget(baseUrl);
  const expected = validateExpectedCommit(expectedCommit);

  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 120) {
    throw new RangeError("Deployment wait attempts must be an integer from 1 to 120.");
  }

  if (!Number.isInteger(intervalMs) || intervalMs < 0 || intervalMs > 60000) {
    throw new RangeError("Deployment wait interval must be an integer from 0 to 60000 ms.");
  }

  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await runHealthSmokeCheck(origin, fetchImplementation, expected);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleepImplementation(intervalMs);
      }
    }
  }

  throw new Error(
    `Staging did not report expected commit ${expected} after ${attempts} attempts: ${lastError?.message || "unknown health-check failure"}`,
    { cause: lastError }
  );
}

export async function runDashboardSmokeCheck(baseUrl, fetchImplementation = fetch) {
  const origin = validateSmokeTarget(baseUrl);
  const response = await fetchImplementation(`${origin}/`, {
    method: "GET",
    headers: { accept: "text/html" },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
    credentials: "omit"
  });
  if (response.status !== 200) throw new Error(`Dashboard endpoint returned HTTP ${response.status}; expected 200.`);
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("text/html")) throw new Error("Dashboard endpoint did not return HTML.");
  const html = await response.text();
  if (!html.includes("BalaBase") || !html.includes("Build With Wisdom") || !html.includes("/api/auth/login")) {
    throw new Error("Dashboard response is missing required BalaBase branding or authentication wiring.");
  }
  return Object.freeze({ passed: true, origin, status: response.status, contentType });
}
export async function runApiBoundarySmokeCheck(baseUrl, fetchImplementation = fetch) {
  const origin = validateSmokeTarget(baseUrl);
  const results = [];

  for (const probe of PROTECTED_API_PROBES) {
    const response = await fetchImplementation(`${origin}${probe.path}`, {
      method: probe.method || "GET",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(10000),
      redirect: "error",
      credentials: "omit"
    });

    if (response.status !== 401) {
      throw new Error(
        `${probe.label} returned HTTP ${response.status} without a session; expected 401.`
      );
    }

    const payload = await response.json();

    if (payload?.success !== false || typeof payload?.error !== "string") {
      throw new Error(
        `${probe.label} did not return the expected unauthenticated error response.`
      );
    }

    results.push(Object.freeze({
      path: probe.path,
      status: response.status,
      rejectedWithoutSession: true
    }));
  }

  return Object.freeze({
    passed: true,
    origin,
    checked: results.length,
    results: Object.freeze(results)
  });
}


function classifyBackupError(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const message = value.toLowerCase();
  if (/(401|403|unauthori[sz]ed|forbidden|access denied|signature|credential|authentication)/.test(message)) {
    return "authorization_or_signature_failure";
  }
  if (/(timeout|timed out|network|fetch failed|socket|dns|connect|econn)/.test(message)) {
    return "network_or_timeout_failure";
  }
  if (/(sha-?256|checksum|hash mismatch|integrity)/.test(message)) {
    return "integrity_verification_failure";
  }
  if (/http\s*[45]\d\d/.test(message)) return "remote_http_failure";
  return "other_backup_failure";
}

export function summarizeRemoteBackupDiagnostics(backups) {
  const targets = backups?.targets && typeof backups.targets === "object"
    ? Object.entries(backups.targets).map(([id, target]) => ({
      id,
      scheduled: target?.scheduled === true,
      remoteWriteVerified: target?.remoteWriteVerified === true,
      remoteReadVerified: target?.remoteReadVerified === true,
      remoteStorageVerified: target?.remoteStorageVerified === true,
      lastErrorCategory: classifyBackupError(target?.lastError),
      lastSuccessAt: target?.lastSuccessAt ?? null,
      lastAttemptAt: target?.lastAttemptAt ?? null
    }))
    : [];
  return Object.freeze({
    provider: typeof backups?.remoteStorageProvider === "string"
      ? backups.remoteStorageProvider
      : null,
    remoteStorageConfigured: backups?.remoteStorageConfigured === true,
    remoteWriteVerified: backups?.remoteWriteVerified === true,
    remoteReadVerified: backups?.remoteReadVerified === true,
    remoteStorageVerified: backups?.remoteStorageVerified === true,
    targetCount: Number.isSafeInteger(backups?.targetCount) ? backups.targetCount : null,
    latestBackupSetVerified: backups?.latestBackupSet?.verified === true,
    lastBackupSetErrorCategory: classifyBackupError(backups?.lastBackupSetError),
    targets
  });
}

function remoteBackupFailure(message, backups) {
  const diagnostics = summarizeRemoteBackupDiagnostics(backups);
  return new Error(`${message} Safe backup diagnostics: ${JSON.stringify(diagnostics)}`);
}

export async function runRemoteBackupSmokeCheck(
  baseUrl,
  fetchImplementation = fetch,
  { requireFileContents = true } = {}
) {
  const origin = validateSmokeTarget(baseUrl);
  const response = await fetchImplementation(`${origin}/health`, {
    method: "GET",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
    credentials: "omit"
  });

  if (response.status !== 200) {
    throw new Error(`Remote backup health probe returned HTTP ${response.status}; expected 200.`);
  }

  const payload = await response.json();
  if (
    payload?.success !== true ||
    payload?.service !== "BalaBase" ||
    payload?.status !== "operational"
  ) {
    throw new Error("Remote backup health probe did not report an operational BalaBase service.");
  }

  const backups = payload.backups;
  if (!backups || backups.remoteStorageConfigured !== true) {
    throw remoteBackupFailure("Remote backup storage is not configured.", backups);
  }
  if (backups.remoteWriteVerified !== true) {
    throw remoteBackupFailure("Remote backup write verification has not passed for every database target.", backups);
  }
  if (backups.remoteReadVerified !== true) {
    throw remoteBackupFailure("Remote backup read-after-write verification has not passed for every database target.", backups);
  }
  if (backups.remoteStorageVerified !== true) {
    throw remoteBackupFailure("The complete remote backup set is not verified.", backups);
  }
  if (backups.lastBackupSetError !== null) {
    throw remoteBackupFailure("The latest remote backup set reports an error.", backups);
  }

  const requiredTargetIds = [
    "core",
    "users",
    "sessions",
    "projects",
    "file-metadata",
    "file-quotas",
    "migration-audit"
  ];
  const targets = backups.targets;
  const targetCount = backups.targetCount;
  if (
    !targets ||
    !Number.isSafeInteger(targetCount) ||
    targetCount < requiredTargetIds.length ||
    Object.keys(targets).length !== targetCount ||
    requiredTargetIds.some(id => !targets[id])
  ) {
    throw remoteBackupFailure("The remote backup set does not cover every required registered database target.", backups);
  }

  const backupSet = backups.latestBackupSet;
  if (
    !backupSet ||
    backupSet.verified !== true ||
    typeof backupSet.backupSetId !== "string" ||
    !/^[a-f0-9-]{16,64}$/i.test(backupSet.backupSetId) ||
    typeof backupSet.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(backupSet.sha256) ||
    backupSet.targetCount !== targetCount ||
    backupSet.consistency?.mode !== "sequential-coordinated" ||
    backupSet.consistency?.atomicSnapshot !== false
  ) {
    throw remoteBackupFailure("The latest remote backup-set manifest is missing, incomplete, or not verified.", backups);
  }

  const fileSnapshot = backups.fileSnapshot;
  const remoteSnapshot = fileSnapshot?.remoteSnapshot;
  if (
    backups.fileContentsIncluded !== true ||
    fileSnapshot?.success !== true ||
    remoteSnapshot?.success !== true ||
    typeof remoteSnapshot.manifestKey !== "string" ||
    !remoteSnapshot.manifestKey.trim() ||
    !Array.isArray(remoteSnapshot.uploaded)
  ) {
    if (!requireFileContents) {
      return Object.freeze({
        passed: true,
        origin,
        provider: backups.remoteStorageProvider,
        backupSetId: backupSet.backupSetId,
        backupSetSha256: backupSet.sha256,
        targetCount,
        fileContentsVerified: false,
        fileCount: 0,
        totalBytes: 0,
        consistency: backupSet.consistency.mode,
        atomicSnapshot: false
      });
    }
    throw remoteBackupFailure("The paired remote file-content snapshot is missing or not verified.", backups);
  }

  // A successful empty snapshot proves only that no file objects were present.
  // The dedicated staging smoke check must prove a real file was uploaded.
  const uploadedFiles = remoteSnapshot.uploaded;
  const uploadedBytes = uploadedFiles.reduce((total, file) => {
    if (
      !file ||
      typeof file.key !== "string" ||
      !file.key.trim() ||
      !Number.isSafeInteger(file.sizeBytes) ||
      file.sizeBytes < 1 ||
      typeof file.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(file.sha256)
    ) {
      throw remoteBackupFailure("The remote file snapshot contains an invalid uploaded-file record.", backups);
    }
    const nextTotal = total + file.sizeBytes;
    if (!Number.isSafeInteger(nextTotal)) {
      throw remoteBackupFailure("The remote file snapshot total size is invalid.", backups);
    }
    return nextTotal;
  }, 0);

  if (
    uploadedFiles.length === 0 ||
    !Number.isSafeInteger(fileSnapshot.totalBytes) ||
    fileSnapshot.totalBytes < 1 ||
    !Number.isSafeInteger(remoteSnapshot.totalBytes) ||
    remoteSnapshot.totalBytes < 1 ||
    !Number.isSafeInteger(remoteSnapshot.fileCount) ||
    remoteSnapshot.fileCount !== uploadedFiles.length ||
    fileSnapshot.totalBytes !== uploadedBytes ||
    remoteSnapshot.totalBytes !== uploadedBytes
  ) {
    if (!requireFileContents) {
      return Object.freeze({
        passed: true,
        origin,
        provider: backups.remoteStorageProvider,
        backupSetId: backupSet.backupSetId,
        backupSetSha256: backupSet.sha256,
        targetCount,
        fileContentsVerified: false,
        fileCount: 0,
        totalBytes: 0,
        consistency: backupSet.consistency.mode,
        atomicSnapshot: false
      });
    }
    throw remoteBackupFailure(
      "The remote file-content snapshot must contain at least one non-empty, checksum-identified file and matching file-count/byte totals.",
      backups
    );
  }

  const fixtureProof = backupSet.fileSnapshot?.smokeFixture;
  if (requireFileContents) {
    const fixtureObject = uploadedFiles.find(file =>
      file?.key === fixtureProof?.key &&
      file?.sizeBytes === fixtureProof?.sizeBytes &&
      file?.sha256 === fixtureProof?.sha256
    );
    if (
      fixtureProof?.verified !== true ||
      fileSnapshot.smokeFixture?.verified !== true ||
      fileSnapshot.smokeFixture.key !== fixtureProof.key ||
      fileSnapshot.smokeFixture.sizeBytes !== fixtureProof.sizeBytes ||
      fileSnapshot.smokeFixture.sha256 !== fixtureProof.sha256 ||
      typeof fixtureProof.key !== "string" ||
      !Number.isSafeInteger(fixtureProof.sizeBytes) ||
      fixtureProof.sizeBytes < 1 ||
      typeof fixtureProof.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(fixtureProof.sha256) ||
      !fixtureObject
    ) {
      throw remoteBackupFailure(
        "The exact staging file-backup fixture is not present in the verified remote backup-set manifest.",
        backups
      );
    }
  }

  return Object.freeze({
    passed: true,
    origin,
    provider: backups.remoteStorageProvider,
    backupSetId: backupSet.backupSetId,
    backupSetSha256: backupSet.sha256,
    targetCount,
    fileContentsVerified: true,
    fixtureVerified: fixtureProof?.verified === true,
    fileCount: uploadedFiles.length,
    totalBytes: uploadedBytes,
    consistency: backupSet.consistency.mode,
    atomicSnapshot: false
  });
}

export async function waitForRemoteBackupSmokeCheck(
  baseUrl,
  {
    fetchImplementation = fetch,
    attempts = 60,
    intervalMs = 10000,
    requireFileContents = true,
    sleepImplementation = duration =>
      new Promise(resolve => setTimeout(resolve, duration))
  } = {}
) {
  validateSmokeTarget(baseUrl);
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 120) {
    throw new RangeError("Remote backup wait attempts must be an integer from 1 to 120.");
  }
  if (!Number.isInteger(intervalMs) || intervalMs < 0 || intervalMs > 60000) {
    throw new RangeError("Remote backup wait interval must be an integer from 0 to 60000 ms.");
  }

  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await runRemoteBackupSmokeCheck(baseUrl, fetchImplementation, {
        requireFileContents
      });
    } catch (error) {
      lastError = error;
      const diagnosticsMarker = "Safe backup diagnostics: ";
      const diagnosticsStart = typeof error?.message === "string"
        ? error.message.indexOf(diagnosticsMarker)
        : -1;
      if (diagnosticsStart >= 0) {
        try {
          const diagnostics = JSON.parse(
            error.message.slice(diagnosticsStart + diagnosticsMarker.length)
          );
          const authorizationFailure =
            diagnostics.lastBackupSetErrorCategory === "authorization_or_signature_failure" ||
            diagnostics.targets?.some(target =>
              target.lastErrorCategory === "authorization_or_signature_failure"
            );
          if (authorizationFailure) {
            throw new Error(
              `Remote backup verification stopped early because Tigris reported an authorization/signature failure: ${error.message}`,
              { cause: error }
            );
          }
        } catch (diagnosticError) {
          if (diagnosticError?.cause === error) throw diagnosticError;
        }
      }
      if (attempt < attempts) await sleepImplementation(intervalMs);
    }
  }

  throw new Error(
    `Remote backup verification did not become ready after ${attempts} attempts: ${lastError?.message || "unknown verification failure"}`,
    { cause: lastError }
  );
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  try {
    const baseUrl = process.env.BALABASE_SMOKE_BASE_URL;
    const expectedCommit = validateExpectedCommit(
      process.env.BALABASE_EXPECTED_COMMIT
    );
    const attempts = process.env.BALABASE_DEPLOYMENT_WAIT_ATTEMPTS === undefined
      ? DEFAULT_DEPLOYMENT_WAIT_ATTEMPTS
      : Number(process.env.BALABASE_DEPLOYMENT_WAIT_ATTEMPTS);
    const intervalMs = process.env.BALABASE_DEPLOYMENT_WAIT_INTERVAL_MS === undefined
      ? DEFAULT_DEPLOYMENT_WAIT_INTERVAL_MS
      : Number(process.env.BALABASE_DEPLOYMENT_WAIT_INTERVAL_MS);

    const health = await waitForDeploymentSmokeCheck(baseUrl, expectedCommit, {
      attempts,
      intervalMs
    });
    const dashboard = await runDashboardSmokeCheck(baseUrl);
    const api = await runApiBoundarySmokeCheck(baseUrl);
    let remoteBackup = null;

    if (process.env.BALABASE_REQUIRE_REMOTE_BACKUP_VERIFICATION === "true") {
      const remoteAttempts = process.env.BALABASE_REMOTE_BACKUP_WAIT_ATTEMPTS === undefined
        ? 60
        : Number(process.env.BALABASE_REMOTE_BACKUP_WAIT_ATTEMPTS);
      const remoteIntervalMs = process.env.BALABASE_REMOTE_BACKUP_WAIT_INTERVAL_MS === undefined
        ? 10000
        : Number(process.env.BALABASE_REMOTE_BACKUP_WAIT_INTERVAL_MS);
      remoteBackup = await waitForRemoteBackupSmokeCheck(baseUrl, {
        attempts: remoteAttempts,
        intervalMs: remoteIntervalMs,
        requireFileContents:
          process.env.BALABASE_REQUIRE_REMOTE_FILE_CONTENT_VERIFICATION === "true"
      });
    }

    console.log(
      `BalaBase smoke check passed: ${health.origin} returned HTTP ${health.status} and status ${health.health} on commit ${health.deployedCommitSha}; ${api.checked} protected API endpoints rejected unauthenticated requests with HTTP 401.`
    );
    if (remoteBackup) {
      console.log(
        remoteBackup.fileContentsVerified
          ? `Remote backup verification passed: backup set ${remoteBackup.backupSetId}, ${remoteBackup.targetCount} database targets, ${remoteBackup.fileCount} file objects, staging fixture included, SHA-256 read-after-write verified. The set is sequential, not an atomic cross-database snapshot.`
          : `Remote database backup verification passed: backup set ${remoteBackup.backupSetId}, ${remoteBackup.targetCount} database targets, SHA-256 read-after-write verified. File-content proof remains outstanding because staging has no verified non-empty file snapshot. The set is sequential, not an atomic cross-database snapshot.`
      );
    }
  } catch (error) {
    console.error(`BalaBase smoke check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
