import test from "node:test";
import assert from "node:assert/strict";

import {
  Stage17RestoreApiErrorMapper
} from "../../src/storage/stage-17-restore-api-error-mapper.js";

test("maps permission denial safely", () => {
  const mapper = new Stage17RestoreApiErrorMapper();

  const result = mapper.map({
    code: "RESTORE_PERMISSION_DENIED",
    message: "Private internal information"
  });

  assert.equal(result.status, 403);
  assert.equal(result.body.code, "RESTORE_PERMISSION_DENIED");
  assert.equal(
    result.body.error,
    "Restore permission denied."
  );
  assert.equal(
    JSON.stringify(result).includes("Private internal information"),
    false
  );
});

test("maps unknown errors without exposing details", () => {
  const mapper = new Stage17RestoreApiErrorMapper();

  const result = mapper.map({
    message: "/private/database/path"
  });

  assert.equal(result.status, 500);
  assert.equal(result.body.code, "RESTORE_FAILED");
  assert.equal(
    JSON.stringify(result).includes("/private/database/path"),
    false
  );
});

test("maps restore conflicts", () => {
  const mapper = new Stage17RestoreApiErrorMapper();

  assert.equal(
    mapper.map({ code: "RESTORE_CONFLICT" }).status,
    409
  );
});
