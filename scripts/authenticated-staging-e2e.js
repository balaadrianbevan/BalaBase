#!/usr/bin/env node

/*
 * BalaBase authenticated staging end-to-end verification.
 * Uses a dedicated test identity. If the identity exists only in the
 * dashboard's separate identity provider, it provisions the matching
 * BalaBase API test identity through the public registration route.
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
let failure = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(path, options = {}) {
  const headers = {
    Origin: origin,
    ...(options.headers || {})
  };
  if (cookie) headers.Cookie = cookie;

  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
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

  // The dashboard currently has its own Firebase identity store, while
  // the independent BalaBase API authenticates against its SQLite user
  // store. Provision this dedicated test identity in the API if needed.
  let login = await jsonRequest("/api/auth/login", "POST", { email, password });

  if (login.response.status === 401) {
    const registration = await jsonRequest("/api/auth/register", "POST", { email, password });

    expectStatus(registration, 202, "BalaBase API test-account registration request");
    assert(registration.body?.success === true, "Registration response did not confirm acceptance.");
    console.log("PASS: generic BalaBase API registration response accepted");

    // The generic registration response intentionally does not disclose
    // whether the identity was new or already existed. Retry login in either
    // case so an incorrect password still fails closed.
    login = await jsonRequest("/api/auth/login", "POST", { email, password });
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

  const fileList = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files`);
  expectStatus(fileList, 200, "File listing");
  assert(fileList.body?.files?.some(item => item.id === fileId), "Uploaded file was not found in the project listing.");

  const download = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`);
  expectStatus(download, 200, "File download");
  assert(download.text === fileContent.toString(), "Downloaded file content did not match the uploaded content.");

  console.log("PASS: authenticated login and current-user identity");
  console.log("PASS: project create and list");
  console.log("PASS: database collection and record create/list");
  console.log("PASS: file upload, list, and exact content download");
} catch (error) {
  failure = error;
} finally {
  // Cleanup in dependency order. Keep trying later cleanup steps if one fails.
  const cleanupErrors = [];
  if (cookie && fileId && projectId) {
    try {
      const result = await request(`/api/storage/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
      expectStatus(result, 200, "File cleanup");
    } catch (error) { cleanupErrors.push(`file cleanup: ${error.message}`); }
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
