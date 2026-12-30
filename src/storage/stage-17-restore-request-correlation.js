/*
 * BALABASE STAGE 17 RESTORE REQUEST CORRELATION
 * Version: 1.0.0
 *
 * Creates server-controlled request correlation IDs.
 *
 * FOR THE GLORY OF YAHUAH
 */

import { randomUUID } from "node:crypto";

export class Stage17RestoreRequestCorrelation {
  constructor(options = {}) {
    this.generateId = options.generateId || randomUUID;
  }

  create() {
    const requestId = this.generateId();

    if (
      typeof requestId !== "string" ||
      !/^[a-zA-Z0-9-]{16,100}$/.test(requestId)
    ) {
      throw new Error("Request ID generator returned an invalid ID.");
    }

    return Object.freeze({
      requestId,
      createdAt: Date.now()
    });
  }

  attach(request) {
    if (!request || typeof request !== "object") {
      throw new TypeError("Request is required.");
    }

    const correlation = this.create();

    Object.defineProperty(request, "stage17Correlation", {
      value: correlation,
      enumerable: false,
      configurable: false,
      writable: false
    });

    return correlation;
  }
}
