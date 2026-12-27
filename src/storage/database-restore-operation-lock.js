/*
 * BALABASE DATABASE RESTORE OPERATION LOCK
 * Version: 1.1.0
 *
 * Features:
 * - Exclusive filesystem lock creation
 * - Cross-process destination protection
 * - Ownership-token verification
 * - Explicit stale-lock inspection
 * - Explicit stale-lock recovery
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from "node:fs";

import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") {
      return false;
    }

    /*
     * Permission errors do not prove the process is dead.
     */
    return true;
  }
}

export class DatabaseRestoreOperationLock {
  constructor() {
    this.held = new Map();
  }

  getLockPath(destinationPath) {
    if (
      typeof destinationPath !== "string" ||
      !destinationPath.trim()
    ) {
      throw new Error("Restore destination is required.");
    }

    return `${resolve(destinationPath)}.balabase-restore.lock`;
  }

  acquire(destinationPath) {
    const key = resolve(destinationPath);
    const lockPath = this.getLockPath(key);

    if (this.held.has(key)) {
      throw new Error(
        "This instance already holds the destination lock."
      );
    }

    mkdirSync(dirname(lockPath), {
      recursive: true
    });

    const token = randomUUID();

    const owner = {
      token,
      pid: process.pid,
      destinationPath: key,
      createdAt: new Date().toISOString()
    };

    let descriptor;

    try {
      descriptor = openSync(lockPath, "wx", 0o600);

      writeFileSync(
        descriptor,
        JSON.stringify(owner),
        "utf8"
      );

      fsyncSync(descriptor);
    } catch (error) {
      if (descriptor !== undefined) {
        closeSync(descriptor);
      }

      if (error.code === "EEXIST") {
        throw new Error(
          "Another process already holds this restore destination lock.",
          { cause: error }
        );
      }

      throw error;
    }

    closeSync(descriptor);

    this.held.set(key, token);

    let released = false;

    return Object.freeze({
      destinationPath: key,

      release: () => {
        if (released) {
          return false;
        }

        let current;

        try {
          current = JSON.parse(
            readFileSync(lockPath, "utf8")
          );
        } catch (error) {
          throw new Error(
            "Cannot verify restore lock ownership.",
            { cause: error }
          );
        }

        if (current.token !== token) {
          throw new Error(
            "Restore lock ownership token does not match."
          );
        }

        unlinkSync(lockPath);

        released = true;
        this.held.delete(key);

        return true;
      }
    });
  }

  isLocked(destinationPath) {
    return existsSync(
      this.getLockPath(destinationPath)
    );
  }

  inspect(destinationPath) {
    const lockPath = this.getLockPath(destinationPath);

    if (!existsSync(lockPath)) {
      return {
        locked: false,
        owner: null,
        ownerAlive: false
      };
    }

    let owner;

    try {
      owner = JSON.parse(
        readFileSync(lockPath, "utf8")
      );
    } catch (error) {
      throw new Error(
        "Restore lock file is malformed. Manual inspection is required.",
        { cause: error }
      );
    }

    if (
      !Number.isSafeInteger(owner.pid) ||
      owner.pid < 1 ||
      typeof owner.token !== "string"
    ) {
      throw new Error(
        "Restore lock owner metadata is invalid."
      );
    }

    return {
      locked: true,
      owner: Object.freeze({ ...owner }),
      ownerAlive: processIsAlive(owner.pid)
    };
  }

  recoverStaleLock(destinationPath, options = {}) {
    if (options.confirmOwnerUnavailable !== true) {
      throw new Error(
        "Explicit stale-lock recovery confirmation is required."
      );
    }

    const lockPath = this.getLockPath(destinationPath);
    const inspection = this.inspect(destinationPath);

    if (!inspection.locked) {
      return false;
    }

    if (inspection.ownerAlive) {
      throw new Error(
        "Lock owner may still be active. Recovery is prohibited."
      );
    }

    /*
     * Recovery is explicit. Never automatically remove locks
     * merely because they are old.
     */
    unlinkSync(lockPath);

    return true;
  }

  get size() {
    return this.held.size;
  }
}
