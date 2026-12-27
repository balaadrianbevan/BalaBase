
/*
 * BALABASE DATABASE RESTORE RECOVERY INCIDENT LOCK
 * Version: 1.1.0
 *
 * Provides exclusive single-writer coordination for
 * recovery incident state files.
 *
 * Features:
 * - Exclusive lock-file creation
 * - Random ownership token
 * - Persistent descriptor ownership
 * - Symlink-resistant inspection
 * - File identity verification
 * - Ownership-checked release
 * - No automatic stale-lock takeover
 *
 * Stale locks require explicit operator assessment.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

function sameFileIdentity(first, second) {
  return (
    first.dev === second.dev &&
    first.ino === second.ino
  );
}

function validateLock(lock) {
  return Boolean(
    lock &&
    typeof lock === "object" &&
    lock.version === 1 &&
    typeof lock.token === "string" &&
    lock.token.length > 0 &&
    Number.isSafeInteger(lock.pid) &&
    lock.pid > 0 &&
    Number.isFinite(lock.createdAt) &&
    lock.createdAt >= 0
  );
}

export class DatabaseRestoreRecoveryIncidentLock {
  constructor(options = {}) {
    const { filePath } = options;

    if (
      typeof filePath !== "string" ||
      filePath.trim().length === 0
    ) {
      throw new TypeError(
        "filePath must be a non-empty string"
      );
    }

    this.filePath = resolve(filePath);
    this.token = null;
    this.descriptor = null;
    this.identity = null;
  }

  inspect() {
    let pathInfo;

    try {
      pathInfo = lstatSync(this.filePath);
    } catch (error) {
      if (error.code === "ENOENT") {
        return {
          exists: false,
          lock: null
        };
      }

      throw error;
    }

    if (
      !pathInfo.isFile() ||
      pathInfo.isSymbolicLink()
    ) {
      throw new Error(
        "Lock path is not a regular file"
      );
    }

    let descriptor;

    try {
      const noFollow = constants.O_NOFOLLOW ?? 0;

      descriptor = openSync(
        this.filePath,
        constants.O_RDONLY | noFollow
      );

      const descriptorInfo = fstatSync(descriptor);

      if (
        !descriptorInfo.isFile() ||
        !sameFileIdentity(pathInfo, descriptorInfo)
      ) {
        throw new Error(
          "Lock file changed during inspection"
        );
      }

      const content = readFileSync(
        descriptor,
        {
          encoding: "utf8",
          position: 0
        }
      );

      let lock;

      try {
        lock = JSON.parse(content);
      } catch (error) {
        throw new Error(
          "Lock file is unreadable or invalid",
          { cause: error }
        );
      }

      if (!validateLock(lock)) {
        throw new Error(
          "Lock file has an invalid structure"
        );
      }

      return {
        exists: true,
        lock: {
          version: lock.version,
          token: lock.token,
          pid: lock.pid,
          createdAt: lock.createdAt
        }
      };
    } finally {
      if (descriptor !== undefined) {
        closeSync(descriptor);
      }
    }
  }

  acquire() {
    if (
      this.token !== null ||
      this.descriptor !== null
    ) {
      throw new Error(
        "This lock instance already owns a lock"
      );
    }

    const token = randomUUID();

    const lock = {
      version: 1,
      token,
      pid: process.pid,
      createdAt: Date.now()
    };

    let descriptor;
    let createdIdentity;

    try {
      const noFollow = constants.O_NOFOLLOW ?? 0;

      descriptor = openSync(
        this.filePath,
        constants.O_WRONLY |
          constants.O_CREAT |
          constants.O_EXCL |
          noFollow,
        0o600
      );

      createdIdentity = fstatSync(descriptor);

      writeFileSync(
        descriptor,
        JSON.stringify(lock, null, 2),
        "utf8"
      );

      fsyncSync(descriptor);

      this.token = token;
      this.descriptor = descriptor;
      this.identity = {
        dev: createdIdentity.dev,
        ino: createdIdentity.ino
      };

      return {
        acquired: true,
        token,
        pid: process.pid,
        createdAt: lock.createdAt
      };
    } catch (error) {
      if (descriptor !== undefined) {
        try {
          const current = lstatSync(this.filePath);

          if (
            createdIdentity &&
            sameFileIdentity(
              createdIdentity,
              current
            )
          ) {
            unlinkSync(this.filePath);
          }
        } catch {
          // Preserve the original acquisition error.
        }

        try {
          closeSync(descriptor);
        } catch {
          // Preserve the original acquisition error.
        }
      }

      if (error.code === "EEXIST") {
        return {
          acquired: false,
          reason: "lock-already-exists"
        };
      }

      throw new Error(
        "Unable to acquire incident lock",
        { cause: error }
      );
    }
  }

  release() {
    if (
      this.token === null ||
      this.descriptor === null
    ) {
      return {
        released: false,
        reason: "not-owner"
      };
    }

    let descriptorInfo;

    try {
      descriptorInfo = fstatSync(this.descriptor);
    } catch (error) {
      throw new Error(
        "Unable to verify lock ownership",
        { cause: error }
      );
    }

    let pathInfo;

    try {
      pathInfo = lstatSync(this.filePath);
    } catch (error) {
      if (error.code === "ENOENT") {
        this.closeOwnedDescriptor();

        return {
          released: false,
          reason: "lock-no-longer-exists"
        };
      }

      throw error;
    }

    if (
      !pathInfo.isFile() ||
      !sameFileIdentity(
        descriptorInfo,
        pathInfo
      ) ||
      !sameFileIdentity(
        this.identity,
        pathInfo
      )
    ) {
      this.closeOwnedDescriptor();

      return {
        released: false,
        reason: "ownership-mismatch"
      };
    }

    const current = this.inspect();

    if (
      !current.exists ||
      current.lock.token !== this.token
    ) {
      this.closeOwnedDescriptor();

      return {
        released: false,
        reason: "ownership-mismatch"
      };
    }

    /*
     * Identity and token are checked immediately before
     * unlinking. Filesystem path operations are not a
     * universal compare-and-delete primitive, so all
     * cooperating processes must respect this lock.
     */
    const finalInfo = lstatSync(this.filePath);

    if (
      !sameFileIdentity(
        descriptorInfo,
        finalInfo
      )
    ) {
      this.closeOwnedDescriptor();

      return {
        released: false,
        reason: "ownership-mismatch"
      };
    }

    unlinkSync(this.filePath);
    this.closeOwnedDescriptor();

    return {
      released: true
    };
  }

  closeOwnedDescriptor() {
    if (this.descriptor !== null) {
      try {
        closeSync(this.descriptor);
      } finally {
        this.descriptor = null;
        this.token = null;
        this.identity = null;
      }
    }
  }

  static assessStaleLock(filePath, options = {}) {
    const {
      minimumAgeMs = 5 * 60 * 1000
    } = options;

    if (
      !Number.isFinite(minimumAgeMs) ||
      minimumAgeMs < 0
    ) {
      throw new RangeError(
        "minimumAgeMs must be non-negative"
      );
    }

    const lock = new DatabaseRestoreRecoveryIncidentLock({
      filePath
    });

    const result = lock.inspect();

    if (!result.exists) {
      return {
        exists: false,
        stale: false,
        reason: "no-lock"
      };
    }

    const ageMs = Math.max(
      0,
      Date.now() - result.lock.createdAt
    );

    return {
      exists: true,
      stale: ageMs >= minimumAgeMs,
      ageMs,
      pid: result.lock.pid,
      reason: ageMs >= minimumAgeMs
        ? "age-threshold-reached-requires-manual-assessment"
        : "lock-within-age-threshold"
    };
  }
}
