import assert from "node:assert/strict";
import test from "node:test";
import { assessPersistentStorageConfiguration } from "./persistent-storage-policy.js";

test("reports an unconfigured optional persistence directory without claiming durability", () => {
  const result = assessPersistentStorageConfiguration({
    paths: { database: "./data/database.sqlite", files: "./data/files" }
  });
  assert.equal(result.status, "unconfigured");
  assert.equal(result.configured, false);
  assert.equal(result.required, false);
  assert.equal(result.mountVerified, false);
  assert.equal(result.outsidePathCount, 0);
  assert.equal(result.unclassifiedPathCount, 2);
  assert.deepEqual(result.outsidePaths, []);
});

test("allows required storage when every path is inside the declared directory", () => {
  const result = assessPersistentStorageConfiguration({
    directory: "/var/data/balabase",
    required: true,
    paths: {
      database: "/var/data/balabase/database.sqlite",
      users: "/var/data/balabase/users.sqlite",
      files: "/var/data/balabase/files"
    }
  });
  assert.equal(result.status, "paths-configured");
  assert.equal(result.configured, true);
  assert.equal(result.required, true);
  assert.equal(result.mountVerified, false);
  assert.deepEqual(result.outsidePaths, []);
});

test("does not treat an empty path map as configured persistent storage", () => {
  const result = assessPersistentStorageConfiguration({
    directory: "/var/data/balabase",
    required: true,
    paths: {}
  });
  assert.equal(result.status, "misconfigured");
  assert.equal(result.configured, false);
  assert.equal(result.pathCount, 0);
  assert.equal(result.outsidePathCount, 0);
  assert.match(result.reason, /No data paths were supplied/);
});

test("identifies paths outside the declared directory", () => {
  const result = assessPersistentStorageConfiguration({
    directory: "/var/data/balabase",
    required: true,
    paths: {
      database: "/var/data/balabase/database.sqlite",
      users: "/opt/app/data/users.sqlite"
    }
  });
  assert.equal(result.status, "misconfigured");
  assert.equal(result.configured, false);
  assert.deepEqual(result.outsidePaths, ["users"]);
});

test("rejects traversal outside the declared directory", () => {
  const result = assessPersistentStorageConfiguration({
    directory: "/var/data/balabase",
    paths: { database: "/var/data/balabase/../other.sqlite" }
  });
  assert.equal(result.configured, false);
  assert.deepEqual(result.outsidePaths, ["database"]);
});

test("accepts relative paths resolved under a relative persistent directory", () => {
  const result = assessPersistentStorageConfiguration({
    directory: "./data",
    paths: { database: "./data/database.sqlite" }
  });
  assert.equal(result.configured, true);
});

test("rejects invalid required flags and directory values", () => {
  assert.throws(() => assessPersistentStorageConfiguration({ required: "true" }), /must be boolean/);
  assert.throws(() => assessPersistentStorageConfiguration({ directory: " " }), /non-empty path/);
});

test("rejects malformed path maps and path entries", () => {
  assert.throws(() => assessPersistentStorageConfiguration({ paths: [] }), /must be an object/);
  assert.throws(() => assessPersistentStorageConfiguration({ paths: { "Bad Name": "/data/db.sqlite" } }), /entries are invalid/);
  assert.throws(() => assessPersistentStorageConfiguration({ paths: { database: "" } }), /entries are invalid/);
});
