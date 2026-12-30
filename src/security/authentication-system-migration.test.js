import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SQLiteUserStore } from "./sqlite-user-store.js";
import { BalaBaseAuthenticationSystem } from "./authentication-system.js";

function hash(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

test("authentication system preserves legacy user, session, and refresh records across schema upgrades", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "balabase-auth-migration-"));
  const paths = {
    userDatabase: path.join(directory, "users.sqlite"),
    sessionDatabase: path.join(directory, "sessions.sqlite"),
    projectDatabase: path.join(directory, "projects.sqlite"),
    refreshTokenDatabase: path.join(directory, "refresh.sqlite"),
    securityAuditDatabase: path.join(directory, "audit.sqlite")
  };
  const userStore = new SQLiteUserStore(paths.userDatabase);
  const user = userStore.createUser({
    email: "legacy-migration@balabase.test",
    passwordHash: `balabase-scrypt-v1$${"a".repeat(32)}$${"b".repeat(128)}`
  });
  userStore.close();

  const rawSessionToken = randomBytes(32).toString("base64url");
  const rawRefreshToken = randomBytes(32).toString("base64url");
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();

  const legacySessions = new DatabaseSync(paths.sessionDatabase);
  legacySessions.exec(`
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);
  legacySessions.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).run(hash(rawSessionToken), user.id, now, new Date(Date.now() + 10 * 60_000).toISOString());
  legacySessions.close();

  const legacyRefresh = new DatabaseSync(paths.refreshTokenDatabase);
  legacyRefresh.exec(`
    CREATE TABLE refresh_tokens (
      token_hash TEXT PRIMARY KEY,
      family_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      revoked_at TEXT
    );
  `);
  legacyRefresh.prepare(`
    INSERT INTO refresh_tokens (token_hash, family_id, user_id, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(hash(rawRefreshToken), "legacy-family", user.id, now, expiresAt);
  legacyRefresh.close();

  const system = new BalaBaseAuthenticationSystem(paths);
  try {
    const existingSession = await system.sessionManager.validateSession(rawSessionToken);
    assert.equal(existingSession.userId, user.id);
    const migratedSessions = await system.sessionAdministration.listSessionsForUser(user.id);
    assert.equal(migratedSessions.length, 1);
    assert.match(migratedSessions[0].sessionId, /^[0-9a-f-]{36}$/i);

    const rotated = system.refreshTokens.rotate(rawRefreshToken);
    assert.equal(rotated.userId, user.id);
    assert.equal(rotated.sessionId, null);

    const sessionColumns = new Set(
      system.sessionStore.db.prepare("PRAGMA table_info(sessions)").all().map(row => row.name)
    );
    const refreshColumns = new Set(
      system.refreshTokenStore.db.prepare("PRAGMA table_info(refresh_tokens)").all().map(row => row.name)
    );
    for (const column of ["session_id", "device_name", "user_agent", "last_seen_at"]) {
      assert.equal(sessionColumns.has(column), true, `Missing session column: ${column}`);
    }
    assert.equal(refreshColumns.has("session_id"), true);

    assert.equal(
      system.refreshTokenStore.db.prepare(
        "SELECT COUNT(*) AS count FROM refresh_tokens WHERE family_id = ?"
      ).get("legacy-family").count,
      2
    );
    assert.equal(
      system.sessionStore.db.prepare(
        "SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?"
      ).get(user.id).count,
      1
    );
  } finally {
    system.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
