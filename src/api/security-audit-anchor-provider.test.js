import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadSecurityAuditAnchorProvider } from "./security-audit-anchor-provider.js";

test("audit anchor provider remains disabled when no module is configured", async () => {
  assert.equal(await loadSecurityAuditAnchorProvider(), null);
});

test("audit anchor provider requires an absolute trusted module path", async () => {
  await assert.rejects(
    () => loadSecurityAuditAnchorProvider({ modulePath: "./anchor.mjs" }),
    /absolute path/
  );
});

test("audit anchor provider validates the create-only immutable store contract", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-audit-provider-"));
  const modulePath = path.join(directory, "provider.mjs");
  writeFileSync(modulePath, `
    export async function createSecurityAuditAnchorStore() {
      return {
        async appendImmutableAnchor() {},
        async getImmutableAnchor() { return null; },
        async getLatestImmutableAnchor() { return null; },
        async close() {}
      };
    }
  `);
  try {
    const provider = await loadSecurityAuditAnchorProvider({ modulePath });
    assert.equal(typeof provider.appendImmutableAnchor, "function");
    assert.equal(typeof provider.getImmutableAnchor, "function");
    assert.equal(typeof provider.getLatestImmutableAnchor, "function");
    await provider.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("audit anchor provider does not expose factory secrets in initialization errors", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-audit-provider-error-"));
  const modulePath = path.join(directory, "provider.mjs");
  writeFileSync(modulePath, 'export async function createSecurityAuditAnchorStore() { throw new Error("private-provider-secret"); }\n');
  try {
    await assert.rejects(
      () => loadSecurityAuditAnchorProvider({ modulePath }),
      error => error.message === "The configured security audit anchor provider could not be initialized." &&
        !error.message.includes("private-provider-secret")
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("audit anchor provider rejects an incomplete immutable store", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-audit-provider-invalid-"));
  const modulePath = path.join(directory, "provider.mjs");
  writeFileSync(modulePath, "export async function createSecurityAuditAnchorStore() { return {}; }\n");
  try {
    await assert.rejects(
      () => loadSecurityAuditAnchorProvider({ modulePath }),
      /immutable store contract/
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
