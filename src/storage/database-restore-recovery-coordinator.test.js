/*
 * BALABASE DATABASE RESTORE RECOVERY COORDINATOR TESTS
 * Version: 1.1.0
 *
 * Tests:
 * - Successful restoration
 * - Failed restoration recording
 * - Destination locking
 * - Unresolved operation protection
 * - Failed attempt limits
 * - Policy enforcement
 * - Lock release after errors
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DatabaseRestoreRecoveryPolicy
} from "./database-restore-recovery-policy.js";

import {
  DatabaseRestoreOperationJournal
} from "./database-restore-operation-journal.js";

import {
  DatabaseRestoreOperationLock
} from "./database-restore-operation-lock.js";

import {
  DatabaseRestoreRecoveryCoordinator
} from "./database-restore-recovery-coordinator.js";

const root = mkdtempSync(
  join(tmpdir(), "balabase-coordinator-tests-")
);

let passed = 0;
let failed = 0;

async function test(name, callback) {
  try {
    await callback();
    passed++;
    process.stdout.write(`PASS: ${name}\n`);
  } catch (error) {
    failed++;
    process.stderr.write(`FAIL: ${name}\n`);
    process.stderr.write(`${error.stack}\n`);
  }
}

function createCoordinator(
  restoreImplementation,
  options = {}
) {
  const journal = new DatabaseRestoreOperationJournal({
    filePath: join(
      root,
      `${options.name ?? "default"}-${Math.random()}.jsonl`
    )
  });

  const policy = new DatabaseRestoreRecoveryPolicy({
    allowOverwrite: options.allowOverwrite ?? false,
    maximumAttempts: options.maximumAttempts ?? 3
  });

  const lock = new DatabaseRestoreOperationLock();

  const authorizationEnforcer =
    options.authorizationEnforcer ?? {
      async enforce(request) {
        assert.equal(request.principalId, "user-test-1");
        assert.equal(request.resourceId, "database-test-1");
        assert.equal(
          request.operatorReference,
          "approved-maintenance"
        );
        return {
          authorized: true,
          authorizationId: "authorization-test-1"
        };
      }
    };

  const coordinator = new DatabaseRestoreRecoveryCoordinator({
    restoreService: {
      restoreDatabase: restoreImplementation
    },
    policy,
    journal,
    lock,
    authorizationEnforcer
  });

  return {
    coordinator,
    journal,
    lock
  };
}

const validOptions = {
  backupPath: join(root, "backup.sqlite"),
  destinationPath: join(root, "destination.sqlite"),
  confirmOfflineRestore: true,
  explicitlyRequested: true,
  principalId: "user-test-1",
  resourceId: "database-test-1",
  operatorReference: "approved-maintenance"
};

async function run() {
  try {
    const successful = createCoordinator(
      async () => ({
        success: true,
        restoredPath: validOptions.destinationPath,
        sha256: "a".repeat(64)
      })
    );

    await test("Coordinates successful restoration", async () => {
      const result = await successful.coordinator.restore(
        validOptions
      );

      assert.equal(result.success, true);
      assert.ok(result.operationId);
      assert.equal(successful.lock.size, 0);
    });

    await test("Records successful operation states", () => {
      const records = successful.journal.list();

      assert.equal(records.length, 2);
      assert.equal(records[0].state, "started");
      assert.equal(records[1].state, "succeeded");
      assert.equal(
        records[0].authorizationId,
        "authorization-test-1"
      );
      assert.equal(
        records[0].operationId,
        records[1].operationId
      );
    });

    const unsuccessful = createCoordinator(
      async () => {
        throw new Error("Simulated restore failure.");
      }
    );

    await test("Records failed restoration", async () => {
      await assert.rejects(
        unsuccessful.coordinator.restore(validOptions),
        /Simulated restore failure/
      );

      const records = unsuccessful.journal.list();

      assert.equal(records.length, 2);
      assert.equal(records[1].state, "failed");
    });

    await test("Releases lock after restoration failure", () => {
      assert.equal(unsuccessful.lock.size, 0);
    });

    await test("Rejects unresolved previous restoration", async () => {
      const setup = createCoordinator(
        async () => ({ success: true })
      );

      setup.journal.append("started", {
        destinationPath: validOptions.destinationPath
      });

      await assert.rejects(
        setup.coordinator.restore(validOptions),
        /earlier restore operation is unresolved/
      );

      assert.equal(setup.journal.list().length, 1);
    });

    await test("Rejects a denied trusted authorization before journaling", async () => {
      const denied = createCoordinator(
        async () => ({ success: true }),
        {
          name: "authorization-denied",
          authorizationEnforcer: {
            async enforce() {
              return { authorized: false };
            }
          }
        }
      );

      await assert.rejects(
        denied.coordinator.restore(validOptions),
        /Restore authorization denied/
      );
      assert.equal(denied.journal.list().length, 0);
      assert.equal(denied.lock.size, 0);
    });

    await test("Rejects restore without offline confirmation", async () => {
      await assert.rejects(
        successful.coordinator.restore({
          ...validOptions,
          confirmOfflineRestore: false
        }),
        /offline restore confirmation/
      );
    });

    await test("Rejects overwrite prohibited by policy", async () => {
      await assert.rejects(
        successful.coordinator.restore({
          ...validOptions,
          overwrite: true
        }),
        /overwrite is prohibited/
      );
    });

    await test("Enforces maximum failed attempts", async () => {
      const limited = createCoordinator(
        async () => {
          throw new Error("Restore attempt failed.");
        },
        {
          maximumAttempts: 2
        }
      );

      for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(
          limited.coordinator.restore(validOptions),
          /Restore attempt failed/
        );
      }

      await assert.rejects(
        limited.coordinator.restore(validOptions),
        /Maximum failed restore attempts reached/
      );

      assert.equal(
        limited.journal.list().length,
        4
      );
    });

    await test("Does not journal policy-rejected operations", () => {
      assert.equal(
        successful.journal.list().length,
        2
      );
    });

    await test("Returns an empty incomplete-operation list after success", () => {
      assert.deepEqual(
        successful.coordinator.getIncompleteOperations(),
        []
      );
    });

  } finally {
    rmSync(root, {
      recursive: true,
      force: true
    });
  }

  process.stdout.write("\n");
  process.stdout.write(
    "BALABASE RESTORE RECOVERY COORDINATOR RESULTS\n"
  );
  process.stdout.write(`PASSED: ${passed}\n`);
  process.stdout.write(`FAILED: ${failed}\n`);
  process.stdout.write(`TOTAL: ${passed + failed}\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

await run();
