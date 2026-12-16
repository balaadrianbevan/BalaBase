
/*
 * BALABASE FILE STORAGE RATE LIMIT TESTS
 * Module: File Storage Request Protection Tests
 * Version: 1.0.1
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import assert from "node:assert/strict";

import {
  BalaBaseFileStorageRateLimit,
  FILE_STORAGE_RATE_LIMITS
} from "./file-storage-rate-limit.js";

import {
  BalaBaseRateLimiter
} from "./rate-limiter.js";

let passed = 0;
let failed = 0;

function test(name, callback) {
  try {
    callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

async function asyncTest(name, callback) {
  try {
    await callback();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (error) {
    console.error(`FAIL: ${name}`);
    console.error(error);
    failed++;
  }
}

function createRequest(method, path, address = "127.0.0.1") {
  return {
    method,
    url: path,
    socket: {
      remoteAddress: address
    },
    headers: {
      "x-forwarded-for": "203.0.113.99"
    }
  };
}

function createResponse() {
  return {
    statusCode: null,
    headers: null,
    body: null,

    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },

    end(body) {
      this.body = body;
    }
  };
}

const storageRateLimit =
  new BalaBaseFileStorageRateLimit();

test("Create file storage rate limiter", () => {
  assert.ok(
    storageRateLimit instanceof BalaBaseFileStorageRateLimit
  );
});

test("Use the existing BalaBase rate limiter", () => {
  assert.ok(
    storageRateLimit.limiter instanceof BalaBaseRateLimiter
  );
});

test("Define upload request policy", () => {
  assert.equal(
    FILE_STORAGE_RATE_LIMITS.upload.maxRequests,
    10
  );
});

test("Define list request policy", () => {
  assert.equal(
    FILE_STORAGE_RATE_LIMITS.list.maxRequests,
    120
  );
});

test("Define download request policy", () => {
  assert.equal(
    FILE_STORAGE_RATE_LIMITS.download.maxRequests,
    120
  );
});

test("Define delete request policy", () => {
  assert.equal(
    FILE_STORAGE_RATE_LIMITS.delete.maxRequests,
    20
  );
});

test("Recognize upload requests", () => {
  assert.equal(
    storageRateLimit.getOperation(
      createRequest(
        "POST",
        "/api/storage/projects/project-1/files"
      )
    ),
    "upload"
  );
});

test("Recognize list requests", () => {
  assert.equal(
    storageRateLimit.getOperation(
      createRequest(
        "GET",
        "/api/storage/projects/project-1/files"
      )
    ),
    "list"
  );
});

test("Recognize download requests", () => {
  assert.equal(
    storageRateLimit.getOperation(
      createRequest(
        "GET",
        "/api/storage/projects/project-1/files/file-1"
      )
    ),
    "download"
  );
});

test("Recognize delete requests", () => {
  assert.equal(
    storageRateLimit.getOperation(
      createRequest(
        "DELETE",
        "/api/storage/projects/project-1/files/file-1"
      )
    ),
    "delete"
  );
});

test("Ignore unrelated API requests", () => {
  assert.equal(
    storageRateLimit.getOperation(
      createRequest("GET", "/api/database/projects/project-1")
    ),
    null
  );
});

test("Ignore unsupported methods", () => {
  assert.equal(
    storageRateLimit.getOperation(
      createRequest(
        "PUT",
        "/api/storage/projects/project-1/files"
      )
    ),
    null
  );
});

test("Reject malformed request objects", () => {
  assert.equal(
    storageRateLimit.getOperation(null),
    null
  );

  assert.equal(
    storageRateLimit.getOperation({}),
    null
  );
});

test("Use the server socket address for client identity", () => {
  const request = createRequest(
    "GET",
    "/api/storage/projects/project-1/files",
    "192.0.2.10"
  );

  const key = storageRateLimit.getClientKey(
    request,
    "list"
  );

  assert.equal(
    key,
    "file-storage:list:192.0.2.10"
  );

  assert.ok(!key.includes("203.0.113.99"));
});

test("Reject requests without a socket address", () => {
  assert.equal(
    storageRateLimit.getClientKey(
      { socket: {} },
      "upload"
    ),
    null
  );
});

test("Allow requests within the upload limit", () => {
  const limiter = new BalaBaseFileStorageRateLimit({
    policies: {
      upload: {
        windowMs: 60_000,
        maxRequests: 2
      }
    }
  });

  const request = createRequest(
    "POST",
    "/api/storage/projects/project-1/files"
  );

  assert.equal(limiter.check(request).limited, false);
  assert.equal(limiter.check(request).limited, false);
});

test("Reject requests exceeding the upload limit", () => {
  const limiter = new BalaBaseFileStorageRateLimit({
    policies: {
      upload: {
        windowMs: 60_000,
        maxRequests: 1
      }
    }
  });

  const request = createRequest(
    "POST",
    "/api/storage/projects/project-1/files"
  );

  limiter.check(request);

  const result = limiter.check(request);

  assert.equal(result.limited, true);
  assert.equal(result.status, 429);
  assert.equal(result.operation, "upload");
  assert.ok(result.retryAfterMs > 0);
});

test("Keep different client addresses independent", () => {
  const limiter = new BalaBaseFileStorageRateLimit({
    policies: {
      upload: {
        windowMs: 60_000,
        maxRequests: 1
      }
    }
  });

  const first = createRequest(
    "POST",
    "/api/storage/projects/project-1/files",
    "192.0.2.1"
  );

  const second = createRequest(
    "POST",
    "/api/storage/projects/project-1/files",
    "192.0.2.2"
  );

  assert.equal(limiter.check(first).limited, false);
  assert.equal(limiter.check(second).limited, false);
});

test("Keep different operations independent", () => {
  const limiter = new BalaBaseFileStorageRateLimit({
    policies: {
      upload: {
        windowMs: 60_000,
        maxRequests: 1
      },
      list: {
        windowMs: 60_000,
        maxRequests: 1
      }
    }
  });

  const upload = createRequest(
    "POST",
    "/api/storage/projects/project-1/files"
  );

  const list = createRequest(
    "GET",
    "/api/storage/projects/project-1/files"
  );

  assert.equal(limiter.check(upload).limited, false);
  assert.equal(limiter.check(list).limited, false);
});

test("Fail safely when a policy is missing", () => {
  const limiter = new BalaBaseFileStorageRateLimit({
    policies: {}
  });

  const result = limiter.check(
    createRequest(
      "POST",
      "/api/storage/projects/project-1/files"
    )
  );

  assert.equal(result.limited, true);
  assert.equal(result.status, 503);
});

test("Require a valid rate limiter", () => {
  assert.throws(
    () => new BalaBaseFileStorageRateLimit({
      limiter: {}
    }),
    TypeError
  );
});

test("Reject invalid middleware handler", () => {
  assert.throws(
    () => storageRateLimit.middleware(null),
    TypeError
  );
});

await asyncTest(
  "Allow middleware requests to reach the handler",
  async () => {
    const limiter = new BalaBaseFileStorageRateLimit();

    let called = false;

    const handler = async () => {
      called = true;
    };

    const middleware = limiter.middleware(handler);

    await middleware(
      createRequest(
        "GET",
        "/api/storage/projects/project-1/files"
      ),
      createResponse()
    );

    assert.equal(called, true);
  }
);

await asyncTest(
  "Return HTTP 429 when middleware limit is exceeded",
  async () => {
    const limiter = new BalaBaseFileStorageRateLimit({
      policies: {
        upload: {
          windowMs: 60_000,
          maxRequests: 1
        }
      }
    });

    let called = false;

    const middleware = limiter.middleware(async () => {
      called = true;
    });

    const request = createRequest(
      "POST",
      "/api/storage/projects/project-1/files"
    );

    // First request should be allowed.
    await middleware(request, createResponse());

    assert.equal(called, true);

    // Reset the flag before testing the second request.
    called = false;

    // Second request should be blocked.
    const response = createResponse();

    await middleware(request, response);

    assert.equal(called, false);
    assert.equal(response.statusCode, 429);

    assert.equal(
      JSON.parse(response.body).code,
      "RATE_LIMIT_EXCEEDED"
    );

    assert.ok(response.headers["Retry-After"]);
  }
);

console.log("\nBALABASE FILE STORAGE RATE LIMIT TEST RESULTS");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);

if (failed > 0) {
  process.exitCode = 1;
} else {
  console.log("ALL FILE STORAGE RATE LIMIT TESTS PASSED");
}
