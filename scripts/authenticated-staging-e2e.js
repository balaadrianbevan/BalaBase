#!/usr/bin/env node

/*
 * BalaBase authenticated staging end-to-end verification.
 * Uses a pre-provisioned, active, email-verified dedicated test identity.
 * It never creates accounts or bypasses email verification.
 * All created project resources are removed in a finally block.
 */

import { randomUUID } from "node:crypto";
import { waitForDeploymentSmokeCheck, validateExpectedCommit } from "./deployment-smoke-check.js";

const baseUrl = (process.env.BALABASE_E2E_BASE_URL || "").replace(/\/$/, "");
const email = process.env.BALABASE_E2E_EMAIL;
const password = process.env.BALABASE_E2E_PASSWORD;
const origin = process.env.BALABASE_E2E_ORIGIN;
const expectedCommit = process.env.BALABASE_EXPECTED_COMMIT;

if (!baseUrl || !email || !password || !origin || !expectedCommit) {
  throw new Error("Authenticated staging E2E configuration is incomplete.");
}

// This deployment serves the dashboard and API from one origin. Refuse to
// send the dedicated test identity if the E2E Origin drifts from that host.
if (new URL(origin).origin !== new URL(baseUrl).origin) {
  throw new Error("Authenticated staging E2E must use the same origin as the deployed dashboard and API.");
}

validateExpectedCommit(expectedCommit);

const runId = randomUUID();
const projectName = `balabase-e2e-${runId}`;
const collectionName = `e2e_records_${runId.replaceAll("-", "").slice(0, 12)}`;
const fileName = `balabase-e2e-${runId}.txt`;
const fileContent = Buffer.from(`BalaBase authenticated staging test ${runId}\n`);

let cookie = null;
let projectId = null;
let collectionId = null;
let fileId = null;
let apiKeyId = null;
let apiKeyToken = null;
let functionApiKeyId = null;
let functionApiKeyToken = null;
let realtimePublishKeyId = null;
let realtimePublishToken = null;
let realtimeSubscribeKeyId = null;
let realtimeSubscribeToken = null;
let quotaBaseline = null;
let failure = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(path, options = {}) {
  const { omitSessionCookie = false, ...fetchOptions } = options;
  const headers = {
    Origin: origin,
    ...(fetchOptions.headers || {})
  };
  if (cookie && !omitSessionCookie) headers.Cookie = cookie;

  const response = await fetch(`${baseUrl}${path}`, {
    ...fetchOptions,
    headers
  });

  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // File downloads are binary and intentionally not JSON.
  }

  return { response, body, text };
}

function expectStatus(result, expected, label) {
  assert(
    result.response.status === expected,
    `${label}: expected HTTP ${expected}, received HTTP ${result.response.status}; response: ${result.text.slice(0, 500)}`
  );
}

function requireId(value, label) {
  assert(value && typeof value.id === "string" && value.id.length > 0, `${label} did not return an ID.`);
  return value.id;
}

async function jsonRequest(path, method, payload) {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

async function waitForFunctionJob(jobId, token, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = "unknown";
  while (Date.now() < deadline) {
    const result = await request(
      `/api/functions/projects/${encodeURIComponent(projectId)}/jobs/${encodeURIComponent(jobId)}`,
      { omitSessionCookie: true, headers: { Authorization: `Bearer ${token}` } }
    );
    expectStatus(result, 200, "Function job inspection");
    const job = result.body?.job;
    assert(job && job.id === jobId, "Function job inspection returned a different job.");
    lastStatus = job.status;
    if (job.status === "succeeded") return job;
    if (job.status === "failed") {
      throw new Error(`Function job ${jobId} failed with ${job.errorCode || "unknown error"}.`);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Function job ${jobId} did not complete within ${timeoutMs} ms (last status: ${lastStatus}).`);
}

try {
  // Refuse to send test credentials or mutate staging unless the deployed
  // service is healthy and is exactly the PR candidate this workflow expects.
  const deploymentWaitAttempts = process.env.BALABASE_E2E_DEPLOYMENT_WAIT_ATTEMPTS === undefined
    ? 60
    : Number(process.env.BALABASE_E2E_DEPLOYMENT_WAIT_ATTEMPTS);
  const deploymentWaitIntervalMs = process.env.BALABASE_E2E_DEPLOYMENT_WAIT_INTERVAL_MS === undefined
    ? 10000
    : Number(process.env.BALABASE_E2E_DEPLOYMENT_WAIT_INTERVAL_MS);
  const health = await waitForDeploymentSmokeCheck(baseUrl, expectedCommit, {
    attempts: deploymentWaitAttempts,
    intervalMs: deploymentWaitIntervalMs
  });
  console.log(`PASS: staging health and exact deployed commit ${health.deployedCommitSha}`);

  // Staging E2E must use a pre-provisioned, active test identity. Do not
  // create accounts here: email-verification policy may require an actual
  // delivery and confirmation flow, and the generic registration response
  // intentionally cannot prove that the identity is ready to authenticate.
  const login = await jsonRequest("/api/auth/login", "POST", { email, password });
  if (login.response.status === 401) {
    throw new Error(
      "The staging E2E identity could not authenticate. Provision an active test account and complete email verification before running this check."
    );
  }

  expectStatus(login, 200, "Login");
  assert(login.body?.success === true, "Login response did not confirm success.");

  const setCookies = typeof login.response.headers.getSetCookie === "function"
    ? login.response.headers.getSetCookie()
    : [login.response.headers.get("set-cookie")].filter(Boolean);
  const sessionCookie = setCookies.find(value =>
    /^(__Host-balabase_session|balabase_session)=/.test(value || "")
  );
  assert(sessionCookie, "Login did not issue the expected session cookie.");
  cookie = sessionCookie.split(";", 1)[0];

  const me = await request("/api/auth/me");
  expectStatus(me, 200, "Current-user check");
  assert(me.body?.success === true && me.body?.user?.email === email, "Current-user identity did not match the dedicated test account.");

  const createdProject = await jsonRequest("/api/projects", "POST", { name: projectName });
  expectStatus(createdProject, 201, "Project creation");
  assert(createdProject.body?.success === true, "Project creation did not succeed.");
  projectId = requireId(createdProject.body.project, "Project creation");

  const projectList = await request("/api/projects");
  expectStatus(projectList, 200, "Project listing");
  assert(projectList.body?.projects?.some(item => item.id === projectId), "New project was not returned in the authenticated project list.");

  const createdApiKey = await jsonRequest(
    `/api/projects/${encodeURIComponent(projectId)}/api-keys`,
    "POST",
    { name: `e2e-storage-read-${runId}`, scopes: ["storage:read"] }
  );
  expectStatus(createdApiKey, 201, "Scoped API key creation");
  apiKeyId = requireId(createdApiKey.body.key, "Scoped API key creation");
  apiKeyToken = createdApiKey.body.token;
  assert(/^bb_live_[A-Za-z0-9_-]{43}$/.test(apiKeyToken || ""), "API key creation did not return a valid one-time token.");

  const createdFunctionApiKey = await jsonRequest(
    `/api/projects/${encodeURIComponent(projectId)}/api-keys`,
    "POST",
    { name: `e2e-function-worker-${runId}`, scopes: ["functions:invoke", "functions:read"] }
  );
  expectStatus(createdFunctionApiKey, 201, "Function worker API key creation");
  functionApiKeyId = requireId(createdFunctionApiKey.body.key, "Function worker API key creation");
  functionApiKeyToken = createdFunctionApiKey.body.token;
  assert(/^bb_live_[A-Za-z0-9_-]{43}$/.test(functionApiKeyToken || ""), "Function API key creation did not return a valid one-time token.");

  const createdRealtimePublishKey = await jsonRequest(
    `/api/projects/${encodeURIComponent(projectId)}/api-keys`,
    "POST",
    { name: `e2e-realtime-publish-${runId}`, scopes: ["realtime:publish"] }
  );
  expectStatus(createdRealtimePublishKey, 201, "Realtime publish API key creation");
  realtimePublishKeyId = requireId(createdRealtimePublishKey.body.key, "Realtime publish API key creation");
  realtimePublishToken = createdRealtimePublishKey.body.token;
  assert(/^bb_live_[A-Za-z0-9_-]{43}$/.test(realtimePublishToken || ""), "Realtime publish key did not return a valid one-time token.");

  const createdRealtimeSubscribeKey = await jsonRequest(
    `/api/projects/${encodeURIComponent(projectId)}/api-keys`,
    "POST",
    { name: `e2e-realtime-subscribe-${runId}`, scopes: ["realtime:subscribe"] }
  );
  expectStatus(createdRealtimeSubscribeKey, 201, "Realtime subscribe API key creation");
  realtimeSubscribeKeyId = requireId(createdRealtimeSubscribeKey.body.key, "Realtime subscribe API key creation");
  realtimeSubscribeToken = createdRealtimeSubscribeKey.body.token;
  assert(/^bb_live_[A-Za-z0-9_-]{43}$/.test(realtimeSubscribeToken || ""), "Realtime subscribe key did not return a valid one-time token.");

  const forbiddenFunctionInvoke = await request(
    `/api/functions/projects/${encodeURIComponent(projectId)}/jobs`,
    {
      method: "POST",
      omitSessionCookie: true,
      headers: { Authorization: `Bearer ${apiKeyToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ functionName: "platform.health-check", payload: {}, maxAttempts: 1 })
    }
  );
  expectStatus(forbiddenFunctionInvoke, 401, "Reject function invocation using storage:read-only API key");

  const unregisteredFunction = await jsonRequest(
    `/api/functions/projects/${encodeURIComponent(projectId)}/jobs`,
    "POST",
    { functionName: "customer.uploaded-script", payload: {}, maxAttempts: 1 }
  );
  expectStatus(unregisteredFunction, 400, "Reject unregistered customer code");
  assert(unregisteredFunction.body?.code === "FUNCTION_NOT_REGISTERED", "Unregistered function rejection did not use the expected code.");

  const aiUsage = await request(`/api/ai/projects/${encodeURIComponent(projectId)}/usage`);
  expectStatus(aiUsage, 200, "Project BalaAI usage");
  assert(Number.isSafeInteger(aiUsage.body?.usage?.requests) && Number.isSafeInteger(aiUsage.body?.usage?.dailyLimit), "BalaAI usage response did not include valid daily counters.");

  // One bounded real inference call verifies the account-scoped path end to
  // end. The configured Cloudflare Workers AI model is on its Free allocation;
  // requests beyond that daily allocation fail closed rather than billing.
  const personalAi = await jsonRequest("/api/ai/personal/generate", "POST", {
    provider: "openai-compatible",
    messages: [{ role: "user", content: "Reply with the exact words: BALABASE PERSONAL AI VERIFIED." }]
  });
  expectStatus(personalAi, 200, "Project-free personal BalaAI generation");
  assert(typeof personalAi.body?.result?.text === "string" &&
    personalAi.body.result.text.trim().length > 0 &&
    personalAi.body.result.text.length <= 24000,
    "Personal BalaAI did not return a bounded non-empty response.");

  const functionJobsPath = `/api/functions/projects/${encodeURIComponent(projectId)}/jobs`;
  const healthTaskQueued = await request(functionJobsPath, {
    method: "POST",
    omitSessionCookie: true,
    headers: { Authorization: `Bearer ${functionApiKeyToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ functionName: "platform.health-check", payload: {}, maxAttempts: 2 })
  });
  expectStatus(healthTaskQueued, 202, "Queue platform health-check task");
  const healthTask = await waitForFunctionJob(requireId(healthTaskQueued.body.job, "Health-check job"), functionApiKeyToken);
  assert(healthTask.result?.status === "healthy", "Platform health-check task did not report healthy service dependencies.");
  assert(Array.isArray(healthTask.result?.checks) && healthTask.result.checks.length >= 6, "Platform health-check task omitted dependency checks.");

  const quotaPath = `/api/storage/projects/${encodeURIComponent(projectId)}/quota`;
  const quotaBefore = await request(quotaPath);
  expectStatus(quotaBefore, 200, "Initial project storage quota");
  assert(Number.isSafeInteger(quotaBefore.body?.quota?.usedBytes) && Number.isSafeInteger(quotaBefore.body?.quota?.usedFiles), "Initial storage quota response did not include valid usage counters.");
  assert(!("ownerId" in quotaBefore.body.quota) && !("projectId" in quotaBefore.body.quota), "Storage quota response exposed internal owner or project identifiers.");
  quotaBaseline = { usedBytes: quotaBefore.body.quota.usedBytes, usedFiles: quotaBefore.body.quota.usedFiles };

  const apiKeyQuota = await request(quotaPath, {
    omitSessionCookie: true,
    headers: { Authorization: `Bearer ${apiKeyToken}` }
  });
  expectStatus(apiKeyQuota, 200, "Storage quota read using storage:read API key");

  const forbiddenApiKeyWrite = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files`, {
    method: "POST",
    omitSessionCookie: true,
    headers: {
      Authorization: `Bearer ${apiKeyToken}`,
      "Content-Type": "text/plain",
      "X-File-Name": `forbidden-${runId}.txt`
    },
    body: Buffer.from("This request must be rejected by the storage:read scope.")
  });
  expectStatus(forbiddenApiKeyWrite, 401, "Reject file upload using storage:read-only API key");

  const keyUsage = await request(`/api/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(apiKeyId)}/usage?limit=50`);
  expectStatus(keyUsage, 200, "Scoped API key usage reporting");
  assert(keyUsage.body?.usage?.some(item => item.method === "GET" && item.route.endsWith("/quota")), "API key quota read was not recorded in usage analytics.");

  const collectionPath = `/api/database/projects/${encodeURIComponent(projectId)}/collections`;
  const createdCollection = await jsonRequest(collectionPath, "POST", {
    name: collectionName,
    description: "Temporary authenticated staging verification",
    fields: [{ name: "label", type: "text", required: true }]
  });
  expectStatus(createdCollection, 201, "Collection creation");
  assert(createdCollection.body?.success === true, "Collection creation did not succeed.");
  collectionId = requireId(createdCollection.body.collection, "Collection creation");

  const recordsPath = `${collectionPath}/${encodeURIComponent(collectionId)}/records`;
  const createdRecord = await jsonRequest(recordsPath, "POST", { label: `verified-${runId}` });
  expectStatus(createdRecord, 201, "Database record creation");
  assert(createdRecord.body?.success === true && createdRecord.body?.record?.id, "Database record creation did not return a record.");

  const listedRecords = await request(recordsPath);
  expectStatus(listedRecords, 200, "Database record listing");
  assert(listedRecords.body?.records?.some(item => item.id === createdRecord.body.record.id), "Created database record was not found.");

  const transactionPath = `/api/database/projects/${encodeURIComponent(projectId)}/transactions`;
  const forbiddenTransaction = await request(transactionPath, {
    method: "POST",
    omitSessionCookie: true,
    headers: { Authorization: `Bearer ${apiKeyToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ operations: [{ type: "create", collectionId, data: { label: `must-not-write-${runId}` } }] })
  });
  expectStatus(forbiddenTransaction, 401, "Reject database transaction using storage:read-only API key");

  const committedTransaction = await jsonRequest(transactionPath, "POST", {
    operations: [{ type: "create", collectionId, data: { label: `atomic-committed-${runId}` } }]
  });
  expectStatus(committedTransaction, 200, "Atomic database transaction commit");
  assert(committedTransaction.body?.atomic === true && committedTransaction.body?.count === 1, "Database transaction did not confirm one atomic operation.");
  assert(typeof committedTransaction.body?.results?.[0]?.id === "string", "Committed transaction did not return the created record ID.");

  const rejectedTransaction = await jsonRequest(transactionPath, "POST", {
    operations: [
      { type: "create", collectionId, data: { label: `atomic-rollback-${runId}` } },
      { type: "update", collectionId, recordId: "missing-rollback-record", data: { label: "must-not-commit" } }
    ]
  });
  expectStatus(rejectedTransaction, 404, "Rollback atomic transaction after a missing record");
  assert(rejectedTransaction.body?.code === "RECORD_NOT_FOUND", "Failed transaction did not report the missing record.");
  const recordsAfterRollback = await request(recordsPath);
  expectStatus(recordsAfterRollback, 200, "Read records after transaction rollback");
  assert(!recordsAfterRollback.body?.records?.some(item => item.label === `atomic-rollback-${runId}`), "A partially applied transaction record remained after rollback.");

  const realtimePath = `/api/realtime/projects/${encodeURIComponent(projectId)}/events`;
  const realtimeTopic = `e2e-${runId}`;
  const forbiddenRealtimePublish = await request(`${realtimePath}?topic=${encodeURIComponent(realtimeTopic)}`, {
    method: "POST",
    omitSessionCookie: true,
    headers: { Authorization: `Bearer ${apiKeyToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "update", payload: { mustNotPublish: true } })
  });
  expectStatus(forbiddenRealtimePublish, 401, "Reject realtime publish using storage:read-only API key");

  const publishRealtime = async value => {
    const result = await request(`${realtimePath}?topic=${encodeURIComponent(realtimeTopic)}`, {
      method: "POST",
      omitSessionCookie: true,
      headers: { Authorization: `Bearer ${realtimePublishToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "record.updated", payload: { value, runId } })
    });
    expectStatus(result, 202, "Publish scoped realtime event");
    assert(typeof result.body?.eventId === "string", "Realtime publish did not return an event ID.");
    return result.body.eventId;
  };
  const firstRealtimeEventId = await publishRealtime("first");
  const secondRealtimeEventId = await publishRealtime("second");
  const realtimeAbort = new AbortController();
  const realtimeStream = await fetch(
    `${baseUrl}${realtimePath}?topic=${encodeURIComponent(realtimeTopic)}`,
    {
      method: "GET",
      headers: { Origin: origin, Authorization: `Bearer ${realtimeSubscribeToken}`, "Last-Event-ID": firstRealtimeEventId },
      signal: realtimeAbort.signal
    }
  );
  expectStatus({ response: realtimeStream, text: "realtime stream" }, 200, "Subscribe to scoped realtime event replay");
  assert(realtimeStream.headers.get("content-type")?.includes("text/event-stream"), "Realtime subscription did not return an SSE stream.");
  const realtimeReader = realtimeStream.body.getReader();
  const realtimeDecoder = new TextDecoder();
  let realtimeFrames = "";
  try {
    const deadline = Date.now() + 8000;
    while (!realtimeFrames.includes(`id: ${secondRealtimeEventId}`) && Date.now() < deadline) {
      let timeout;
      const next = await Promise.race([
        realtimeReader.read(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Realtime replay timed out.")), Math.max(1, deadline - Date.now())); })
      ]).finally(() => clearTimeout(timeout));
      if (next.done) break;
      realtimeFrames += realtimeDecoder.decode(next.value, { stream: true });
    }
    assert(realtimeFrames.includes(`id: ${secondRealtimeEventId}`), "Realtime replay did not resume after the supplied event ID.");
    assert(realtimeFrames.includes('"value":"second"'), "Realtime replay returned the wrong event payload.");
    assert(!realtimeFrames.includes(`id: ${firstRealtimeEventId}`), "Realtime replay included the event at or before the cursor.");
  } finally {
    realtimeAbort.abort();
    await realtimeReader.cancel().catch(() => {});
  }

  const upload = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files`, {
    method: "POST",
    headers: {
      "Content-Type": "text/plain",
      "X-File-Name": fileName
    },
    body: fileContent
  });
  expectStatus(upload, 201, "File upload");
  assert(upload.body?.success === true, "File upload did not succeed.");
  fileId = requireId(upload.body.file, "File upload");

  const quotaAfterUpload = await request(quotaPath);
  expectStatus(quotaAfterUpload, 200, "Storage quota after upload");
  assert(quotaAfterUpload.body.quota.usedFiles === quotaBaseline.usedFiles + 1, "Storage quota file count did not increase after upload.");
  assert(quotaAfterUpload.body.quota.usedBytes === quotaBaseline.usedBytes + fileContent.length, "Storage quota byte count did not increase by the uploaded file size.");

  const fileList = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files`);
  expectStatus(fileList, 200, "File listing");
  assert(fileList.body?.files?.some(item => item.id === fileId), "Uploaded file was not found in the project listing.");

  const download = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`);
  expectStatus(download, 200, "File download");
  assert(download.text === fileContent.toString(), "Downloaded file content did not match the uploaded content.");

  const storageTaskQueued = await request(functionJobsPath, {
    method: "POST",
    omitSessionCookie: true,
    headers: { Authorization: `Bearer ${functionApiKeyToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ functionName: "platform.project-storage-report", payload: {}, maxAttempts: 2 })
  });
  expectStatus(storageTaskQueued, 202, "Queue project storage report");
  const storageTask = await waitForFunctionJob(requireId(storageTaskQueued.body.job, "Storage report job"), functionApiKeyToken);
  assert(storageTask.result?.usedBytes === quotaAfterUpload.body.quota.usedBytes, "Worker storage report did not match authoritative quota bytes.");
  assert(storageTask.result?.usedFiles === quotaAfterUpload.body.quota.usedFiles, "Worker storage report did not match authoritative quota file count.");
  assert(!("ownerId" in storageTask.result), "Worker storage report exposed the project owner identifier.");

  const aiStatusQueued = await request(functionJobsPath, {
    method: "POST",
    omitSessionCookie: true,
    headers: { Authorization: `Bearer ${functionApiKeyToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ functionName: "platform.ai-provider-status", payload: {}, maxAttempts: 2 })
  });
  expectStatus(aiStatusQueued, 202, "Queue BalaAI provider status task");
  const aiStatusTask = await waitForFunctionJob(requireId(aiStatusQueued.body.job, "AI provider status job"), functionApiKeyToken);
  assert(Number.isSafeInteger(aiStatusTask.result?.registeredProviders) && Array.isArray(aiStatusTask.result?.providers), "BalaAI provider task returned an invalid readiness report.");

  const functionKeyUsage = await request(`/api/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(functionApiKeyId)}/usage?limit=50`);
  expectStatus(functionKeyUsage, 200, "Function API key usage reporting");
  assert(functionKeyUsage.body?.usage?.some(item => item.method === "POST" && item.route.includes("/api/functions/")), "Function API key usage was not recorded.");

  console.log("PASS: authenticated login and current-user identity");
  console.log("PASS: project create and list");
  console.log("PASS: database collection and record create/list");
  console.log("PASS: atomic database commit, rollback isolation and database API-key scope enforcement");
  console.log("PASS: realtime publish/subscribe API-key scopes and Last-Event-ID replay");
  console.log("PASS: file upload, list, exact content download, and quota accounting");
  console.log("PASS: project API-key scope enforcement and usage analytics");
  console.log("PASS: BalaAI daily usage reporting and provider readiness task");
  console.log("PASS: real project-free personal BalaAI inference and account-scoped quota path");
  console.log("PASS: allowlisted function execution, scoped job inspection, storage report and worker health checks");
} catch (error) {
  failure = error;
} finally {
  // Cleanup in dependency order. Keep trying later cleanup steps if one fails.
  const cleanupErrors = [];
  if (cookie && fileId && projectId) {
    try {
      const result = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
      expectStatus(result, 200, "File cleanup");
      if (quotaBaseline) {
        const quotaAfterCleanup = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/quota`);
        expectStatus(quotaAfterCleanup, 200, "Storage quota after file cleanup");
        assert(quotaAfterCleanup.body.quota.usedBytes === quotaBaseline.usedBytes && quotaAfterCleanup.body.quota.usedFiles === quotaBaseline.usedFiles, "Storage quota did not return to its pre-test baseline after file cleanup.");
        console.log("PASS: storage quota returned to its pre-test baseline after cleanup");
      }
    } catch (error) { cleanupErrors.push(`file cleanup/quota verification: ${error.message}`); }
  }
  if (cookie && realtimeSubscribeKeyId && projectId) {
    try {
      const result = await request(`/api/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(realtimeSubscribeKeyId)}`, { method: "DELETE" });
      expectStatus(result, 200, "Realtime subscribe API key cleanup");
      realtimeSubscribeToken = null;
    } catch (error) { cleanupErrors.push(`realtime subscribe API key cleanup: ${error.message}`); }
  }
  if (cookie && realtimePublishKeyId && projectId) {
    try {
      const result = await request(`/api/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(realtimePublishKeyId)}`, { method: "DELETE" });
      expectStatus(result, 200, "Realtime publish API key cleanup");
      realtimePublishToken = null;
    } catch (error) { cleanupErrors.push(`realtime publish API key cleanup: ${error.message}`); }
  }
  if (cookie && functionApiKeyId && projectId) {
    try {
      const result = await request(`/api/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(functionApiKeyId)}`, { method: "DELETE" });
      expectStatus(result, 200, "Function API key cleanup");
      functionApiKeyToken = null;
    } catch (error) { cleanupErrors.push(`function API key cleanup: ${error.message}`); }
  }
  if (cookie && apiKeyId && projectId) {
    try {
      const result = await request(`/api/projects/${encodeURIComponent(projectId)}/api-keys/${encodeURIComponent(apiKeyId)}`, { method: "DELETE" });
      expectStatus(result, 200, "API key cleanup");
      apiKeyToken = null;
    } catch (error) { cleanupErrors.push(`API key cleanup: ${error.message}`); }
  }
  if (cookie && collectionId && projectId) {
    try {
      const result = await request(`/api/database/projects/${encodeURIComponent(projectId)}/collections/${encodeURIComponent(collectionId)}`, { method: "DELETE" });
      expectStatus(result, 200, "Collection cleanup");
    } catch (error) { cleanupErrors.push(`collection cleanup: ${error.message}`); }
  }
  if (cookie && projectId) {
    try {
      const result = await request(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
      expectStatus(result, 200, "Project cleanup");
    } catch (error) { cleanupErrors.push(`project cleanup: ${error.message}`); }
  }
  if (cookie) {
    try {
      const logout = await request("/api/auth/logout", { method: "POST" });
      expectStatus(logout, 200, "Logout");
      cookie = null;
      const afterLogout = await request("/api/auth/me");
      expectStatus(afterLogout, 401, "Session invalidation after logout");
      console.log("PASS: logout and session invalidation");
    } catch (error) { cleanupErrors.push(`logout/session invalidation: ${error.message}`); }
  }

  if (cleanupErrors.length) {
    const cleanupFailure = new Error(`Cleanup incomplete: ${cleanupErrors.join("; ")}`);
    if (failure) failure = new AggregateError([failure, cleanupFailure], "E2E test and cleanup failed.");
    else failure = cleanupFailure;
  }
}

if (failure) {
  console.error("FAIL: authenticated staging E2E verification");
  console.error(failure);
  process.exitCode = 1;
} else {
  console.log("PASS: authenticated staging E2E verification completed and temporary resources were cleaned up.");
}
