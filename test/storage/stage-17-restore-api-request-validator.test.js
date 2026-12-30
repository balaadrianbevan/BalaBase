import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreApiRequestValidator
} from "../../src/storage/stage-17-restore-api-request-validator.js";

test("accepts valid restore request", () => {
  const validator = new Stage17RestoreApiRequestValidator();

  const result = validator.validate({
    backupPath: "/backups/backup.sqlite",
    destinationPath: "/data/database.sqlite",
    offlineConfirmed: true
  });

  assert.equal(result.offlineConfirmed, true);
  assert.equal(result.backupPath, "/backups/backup.sqlite");
});

test("rejects unexpected identity fields", () => {
  const validator = new Stage17RestoreApiRequestValidator();

  assert.throws(() =>
    validator.validate({
      backupPath: "/backups/a.sqlite",
      destinationPath: "/data/a.sqlite",
      principalId: "client-user"
    })
  );
});

test("rejects invalid SHA-256", () => {
  const validator = new Stage17RestoreApiRequestValidator();

  assert.throws(() =>
    validator.validate({
      backupPath: "/backups/a.sqlite",
      destinationPath: "/data/a.sqlite",
      expectedSha256: "invalid"
    })
  );
});

test("rejects invalid offline confirmation", () => {
  const validator = new Stage17RestoreApiRequestValidator();

  assert.throws(() =>
    validator.validate({
      backupPath: "/backups/a.sqlite",
      destinationPath: "/data/a.sqlite",
      offlineConfirmed: "yes"
    })
  );
});
