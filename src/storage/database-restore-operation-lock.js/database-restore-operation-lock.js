
/*
 * BALABASE DATABASE RESTORE OPERATION LOCK
 * Version: 1.0.0
 *
 * Prevents concurrent restore operations
 * targeting the same destination within this process.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

import { resolve } from "node:path";

export class DatabaseRestoreOperationLock {
  constructor() {
    this.locks = new Set();
  }

  acquire(destinationPath) {
    if (
      typeof destinationPath !== "string" ||
      !destinationPath.trim()
    ) {
      throw new Error("Restore destination is required.");
    }

    const key = resolve(destinationPath);

    if (this.locks.has(key)) {
      throw new Error(
        "A restore operation already holds this destination lock."
      );
    }

    this.locks.add(key);

    let released = false;

    return Object.freeze({
      destinationPath: key,

      release: () => {
        if (released) {
          return false;
        }

        released = true;
        this.locks.delete(key);

        return true;
      }
    });
  }

  isLocked(destinationPath) {
    return this.locks.has(resolve(destinationPath));
  }

  get size() {
    return this.locks.size;
  }
}
