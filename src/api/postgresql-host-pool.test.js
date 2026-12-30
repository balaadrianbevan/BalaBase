import assert from "node:assert/strict";
import { test } from "node:test";
import { createPool } from "./postgresql-host-pool.js";

test("PostgreSQL host pool rejects missing and malformed URLs", async () => {
  await assert.rejects(() => createPool(), /connection string is required/);
  await assert.rejects(() => createPool({ connectionString: "https://db.example/db" }), /must identify a database/);
  await assert.rejects(() => createPool({ connectionString: "postgres://db.example/db?sslmode=disable" }), /TLS cannot be disabled/);
});

test("PostgreSQL host pool validates safe pool bounds before opening a connection", async () => {
  await assert.rejects(() => createPool({
    connectionString: "postgres://user:secret@127.0.0.1:1/db",
    max: 0
  }), /max must be between/);
});
