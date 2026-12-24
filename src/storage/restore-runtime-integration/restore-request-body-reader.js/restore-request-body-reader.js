/*
 * BALABASE RESTORE REQUEST BODY READER
 * Version: 1.0.0
 * FOR THE GLORY OF YAHUAH
 */

export class RestoreRequestBodyReader {
  constructor(options = {}) {
    this.maximumBytes = options.maximumBytes ?? 65536;

    if (
      !Number.isSafeInteger(this.maximumBytes) ||
      this.maximumBytes < 1
    ) {
      throw new TypeError("Invalid request body limit");
    }
  }

  async read(request) {
    if (!request || typeof request.on !== "function") {
      throw new TypeError("A readable HTTP request is required");
    }

    const chunks = [];
    let totalBytes = 0;

    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(chunk);

      totalBytes += buffer.length;

      if (totalBytes > this.maximumBytes) {
        const error = new Error("Request body too large");
        error.statusCode = 413;
        throw error;
      }

      chunks.push(buffer);
    }

    if (totalBytes === 0) {
      return {};
    }

    let parsed;

    try {
      parsed = JSON.parse(
        Buffer.concat(chunks).toString("utf8")
      );
    } catch {
      const error = new Error("Invalid JSON request body");
      error.statusCode = 400;
      throw error;
    }

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      const error = new Error("Request body must be a JSON object");
      error.statusCode = 400;
      throw error;
    }

    return parsed;
  }
}
