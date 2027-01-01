import test from "node:test";
import assert from "node:assert/strict";
import {
  TigrisObjectStorage,
  TigrisObjectStorageError
} from "./tigris-object-storage.js";

const config = {
  endpoint: "https://t3.storage.dev",
  region: "auto",
  bucket: "balabase-phase1-backups",
  accessKeyId: "TESTACCESSKEY",
  secretAccessKey: "test-secret-only"
};

function mockClient(handler) {
  const calls = [];
  return {
    calls,
    client: {
      async send(command) {
        calls.push(command);
        return handler(command, calls.length);
      }
    }
  };
}

test("uploads bytes through the maintained S3 SDK command", async () => {
  const mock = mockClient(command => {
    assert.equal(command.constructor.name, "PutObjectCommand");
    assert.equal(command.input.Bucket, config.bucket);
    assert.equal(command.input.Key, "database/core/test.sqlite");
    assert.equal(command.input.ContentType, "application/vnd.sqlite3");
    assert.equal(Buffer.from(command.input.Body).toString(), "synthetic-backup");
    return {};
  });

  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });
  const result = await storage.putObject({
    key: "database/core/test.sqlite",
    body: Buffer.from("synthetic-backup"),
    contentType: "application/vnd.sqlite3"
  });

  assert.equal(result.success, true);
  assert.equal(result.sizeBytes, 16);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.equal(mock.calls.length, 1);
});

test("downloads objects and independently calculates SHA-256", async () => {
  const mock = mockClient(command => {
    assert.equal(command.constructor.name, "GetObjectCommand");
    return {
      Body: {
        async transformToByteArray() {
          return Buffer.from("synthetic-backup");
        }
      }
    };
  });
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  const result = await storage.getObject({
    key: "database/core/test.sqlite"
  });

  assert.equal(result.body.toString(), "synthetic-backup");
  assert.equal(result.sizeBytes, 16);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
});

test("supports object metadata lookup and deletion", async () => {
  const mock = mockClient(command => {
    if (command.constructor.name === "HeadObjectCommand") {
      return { ETag: '"synthetic-etag"' };
    }
    assert.equal(command.constructor.name, "DeleteObjectCommand");
    return {};
  });
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  const head = await storage.headObject({ key: "database/a.sqlite" });
  const deleted = await storage.deleteObject({ key: "database/a.sqlite" });

  assert.deepEqual(head, {
    exists: true,
    key: "database/a.sqlite",
    etag: '"synthetic-etag"'
  });
  assert.deepEqual(deleted, {
    success: true,
    key: "database/a.sqlite"
  });
  assert.equal(mock.calls.length, 2);
});

test("lists objects through ListObjectsV2 and normalizes metadata", async () => {
  const mock = mockClient(command => {
    assert.equal(command.constructor.name, "ListObjectsV2Command");
    assert.equal(command.input.Bucket, config.bucket);
    assert.equal(command.input.Prefix, "database/core/");
    return {
      IsTruncated: false,
      Contents: [{
        Key: "database/core/a.sqlite",
        LastModified: new Date("2026-12-01T00:00:00.000Z"),
        Size: 123
      }]
    };
  });
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  const result = await storage.listObjects({
    prefix: "database/core/"
  });

  assert.deepEqual(result, {
    objects: [{
      key: "database/core/a.sqlite",
      lastModified: "2026-12-01T00:00:00.000Z",
      sizeBytes: 123
    }],
    isTruncated: false,
    nextContinuationToken: null
  });
});

test("paginates all remote objects with continuation tokens", async () => {
  const mock = mockClient((command, call) => {
    assert.equal(command.constructor.name, "ListObjectsV2Command");
    if (call === 1) {
      assert.equal(command.input.ContinuationToken, undefined);
      return {
        IsTruncated: true,
        NextContinuationToken: "next-page",
        Contents: [{
          Key: "database/a.sqlite",
          LastModified: new Date("2026-12-01T00:00:00Z"),
          Size: 1
        }]
      };
    }
    assert.equal(command.input.ContinuationToken, "next-page");
    return {
      IsTruncated: false,
      Contents: [{
        Key: "database/b.sqlite",
        LastModified: new Date("2026-12-02T00:00:00Z"),
        Size: 2
      }]
    };
  });
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  const objects = await storage.listAllObjects({
    prefix: "database/"
  });

  assert.deepEqual(
    objects.map(item => item.key),
    ["database/a.sqlite", "database/b.sqlite"]
  );
  assert.equal(mock.calls.length, 2);
});

test("fails closed when credentials are missing and preserves local mode", () => {
  assert.throws(
    () => TigrisObjectStorage.fromEnvironment({
      BALABASE_BACKUP_STORAGE_PROVIDER: "tigris",
      BALABASE_TIGRIS_BUCKET: config.bucket,
      BALABASE_TIGRIS_ACCESS_KEY_ID: config.accessKeyId
    }),
    /secret access key is required/i
  );

  assert.equal(
    TigrisObjectStorage.fromEnvironment({
      BALABASE_BACKUP_STORAGE_PROVIDER: "local"
    }),
    null
  );
});

test("rejects unsafe keys, invalid prefixes, and non-HTTPS endpoints", async () => {
  const mock = mockClient(() => ({}));
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  await assert.rejects(
    storage.putObject({ key: "../private", body: "x" }),
    /relative path/
  );
  for (const prefix of [
    "../private/", "/absolute/", "database/../private/", "database//",
    "database/./private/", "database%2fprivate/", "database\\\\private/",
    "database/\\u0000private/"
  ]) {
    await assert.rejects(
      storage.listObjects({ prefix }),
      /prefix is invalid/
    );
  }
  await assert.rejects(
    storage.listObjects({ prefix: "/" }),
    /prefix is invalid/
  );
  assert.equal(mock.calls.length, 0);

  assert.throws(
    () => new TigrisObjectStorage({
      ...config,
      endpoint: "http://example.com"
    }),
    /HTTPS/
  );
});

test("preserves safe S3 authorization codes without exposing credentials or raw errors", async () => {
  for (const providerCode of [
    "SignatureDoesNotMatch",
    "InvalidAccessKeyId",
    "AccessDenied"
  ]) {
    const mock = mockClient(() => {
      const error = new Error("private SDK error must not escape");
      error.name = providerCode;
      error.Code = providerCode;
      error.$metadata = { httpStatusCode: 403 };
      throw error;
    });
    const storage = new TigrisObjectStorage({
      ...config,
      client: mock.client
    });

    await assert.rejects(
      storage.putObject({ key: "database/test.sqlite", body: "x" }),
      error =>
        error instanceof TigrisObjectStorageError &&
        error.status === 403 &&
        error.code === "TIGRIS_AUTHORIZATION_ERROR" &&
        error.providerCode === providerCode &&
        error.message.includes(providerCode) &&
        !/test-secret-only|TESTACCESSKEY|private SDK error/.test(error.message)
    );
  }
});

test("rejects repeated continuation tokens and enforces listing limits", async () => {
  const mock = mockClient(() => ({
    IsTruncated: true,
    NextContinuationToken: "same",
    Contents: []
  }));
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  await assert.rejects(
    storage.listAllObjects({ prefix: "database/" }),
    /invalid or repeated continuation token/
  );
  await assert.rejects(
    storage.listObjects({ maxKeys: 1001 }),
    /maxKeys/
  );
});


test("closes the S3 client once and rejects later operations", async () => {
  let destroyCalls = 0;
  const mock = mockClient(() => ({}));
  mock.client.destroy = () => { destroyCalls += 1; };
  const storage = new TigrisObjectStorage({
    ...config,
    client: mock.client
  });

  assert.equal(storage.close(), true);
  assert.equal(storage.close(), false);
  assert.equal(destroyCalls, 1);
  await assert.rejects(
    storage.listObjects({ prefix: "database/" }),
    error => error.code === "STORAGE_CLOSED"
  );
  assert.equal(mock.calls.length, 0);
});


test("uses conditional S3 create-only writes when ifAbsent is requested", async () => {
  const mock = mockClient(command => {
    assert.equal(command.constructor.name, "PutObjectCommand");
    assert.equal(command.input.IfNoneMatch, "*");
    return {};
  });
  const storage = new TigrisObjectStorage({ ...config, client: mock.client });
  const result = await storage.putObject({
    key: "file-snapshots/snapshot-a/file.bin",
    body: Buffer.from("immutable payload"),
    ifAbsent: true
  });
  assert.equal(result.success, true);
  assert.equal(mock.calls.length, 1);
});

test("maps conditional create collisions to OBJECT_ALREADY_EXISTS without leaking provider errors", async () => {
  const mock = mockClient(() => {
    const error = new Error("private provider response");
    error.name = "PreconditionFailed";
    error.Code = "PreconditionFailed";
    error.$metadata = { httpStatusCode: 412 };
    throw error;
  });
  const storage = new TigrisObjectStorage({ ...config, client: mock.client });
  await assert.rejects(
    storage.putObject({
      key: "file-snapshots/snapshot-a/file.bin",
      body: Buffer.from("immutable payload"),
      ifAbsent: true
    }),
    error =>
      error instanceof TigrisObjectStorageError &&
      error.code === "OBJECT_ALREADY_EXISTS" &&
      error.status === 412 &&
      !error.message.includes("private provider response")
  );
});

test("rejects non-boolean conditional create options before making a request", async () => {
  const mock = mockClient(() => ({}));
  const storage = new TigrisObjectStorage({ ...config, client: mock.client });
  await assert.rejects(
    storage.putObject({
      key: "database/test.sqlite",
      body: "payload",
      ifAbsent: "true"
    }),
    /ifAbsent must be boolean/
  );
  assert.equal(mock.calls.length, 0);
});
