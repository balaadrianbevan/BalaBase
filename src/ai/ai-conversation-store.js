/*
 * BALABASE AI CONVERSATION STORE
 * Bounded, owner- and project-scoped conversation persistence.
 * FOR THE GLORY OF YAHUAH
 */
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const MAX_TITLE = 120;
const MAX_MESSAGES = 200;
const MAX_CONTENT = 24000;
const MAX_TOTAL = 100000;
const MAX_CONVERSATIONS = 100;

export class AiConversationStoreError extends Error {
  constructor(message, code = "AI_CONVERSATION_STORE_ERROR", status = 400) {
    super(message);
    this.name = "AiConversationStoreError";
    this.code = code;
    this.status = status;
  }
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 ||
      value.includes("/") || value.includes("\\") || value.includes("\0")) {
    throw new AiConversationStoreError(`Invalid ${label}.`, "INVALID_AI_CONVERSATION");
  }
  return value.trim();
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    throw new AiConversationStoreError("Conversation messages are invalid.", "INVALID_AI_MESSAGES");
  }
  let total = 0;
  const normalized = messages.map(message => {
    if (!message || typeof message !== "object" || Array.isArray(message) ||
        !["system", "user", "assistant"].includes(message.role) ||
        typeof message.content !== "string" || !message.content.trim() ||
        message.content.length > MAX_CONTENT) {
      throw new AiConversationStoreError("Conversation messages are invalid.", "INVALID_AI_MESSAGES");
    }
    total += message.content.length;
    if (total > MAX_TOTAL) {
      throw new AiConversationStoreError("Conversation exceeds the storage limit.", "AI_CONVERSATION_TOO_LARGE");
    }
    return { role: message.role, content: message.content };
  });
  return normalized;
}

function present(row) {
  if (!row) return null;
  let messages;
  try { messages = JSON.parse(row.messages_json); }
  catch { throw new AiConversationStoreError("Stored conversation data is invalid.", "AI_CONVERSATION_INTEGRITY_ERROR"); }
  return Object.freeze({
    id: row.id, projectId: row.project_id, title: row.title,
    messages: Object.freeze(messages.map(message => Object.freeze(message))),
    createdAt: row.created_at, updatedAt: row.updated_at
  });
}

export class SQLiteAiConversationStore {
  constructor(databasePath = "./data/balabase-ai-conversations.sqlite", { now = Date.now } = {}) {
    if (typeof databasePath !== "string" || !databasePath.trim() || typeof now !== "function") {
      throw new AiConversationStoreError("A valid database path and clock are required.", "INVALID_DATABASE_PATH");
    }
    this.now = now;
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ai_conversations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        messages_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_conversations_owner_project_updated
        ON ai_conversations(user_id, project_id, updated_at DESC, id);
    `);
  }

  create({ projectId, userId, title = "New conversation", messages } = {}) {
    const project = required(projectId, "project ID");
    const user = required(userId, "user ID");
    if (typeof title !== "string" || !title.trim() || title.trim().length > MAX_TITLE) {
      throw new AiConversationStoreError("Conversation title is invalid.", "INVALID_AI_CONVERSATION_TITLE");
    }
    const normalized = normalizeMessages(messages);
    const count = this.db.prepare("SELECT COUNT(*) AS total FROM ai_conversations WHERE user_id=? AND project_id=?").get(user, project).total;
    if (count >= MAX_CONVERSATIONS) {
      throw new AiConversationStoreError("The project conversation limit has been reached.", "AI_CONVERSATION_LIMIT", 429);
    }
    const id = randomUUID();
    const timestamp = this.now();
    this.db.prepare(`INSERT INTO ai_conversations
      (id,project_id,user_id,title,messages_json,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?)`).run(id, project, user, title.trim(), JSON.stringify(normalized), timestamp, timestamp);
    return this.get({ id, projectId: project, userId: user });
  }

  list({ projectId, userId, limit = 25, before = null } = {}) {
    const project = required(projectId, "project ID");
    const user = required(userId, "user ID");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 ||
        (before !== null && (!Number.isSafeInteger(before) || before < 0))) {
      throw new AiConversationStoreError("Conversation pagination is invalid.", "INVALID_AI_CONVERSATION_PAGE");
    }
    const rows = before === null
      ? this.db.prepare(`SELECT * FROM ai_conversations WHERE user_id=? AND project_id=?
          ORDER BY updated_at DESC,id LIMIT ?`).all(user, project, limit)
      : this.db.prepare(`SELECT * FROM ai_conversations WHERE user_id=? AND project_id=? AND updated_at<?
          ORDER BY updated_at DESC,id LIMIT ?`).all(user, project, before, limit);
    return rows.map(present);
  }

  get({ id, projectId, userId } = {}) {
    const conversation = required(id, "conversation ID");
    const project = required(projectId, "project ID");
    const user = required(userId, "user ID");
    return present(this.db.prepare(`SELECT * FROM ai_conversations
      WHERE id=? AND project_id=? AND user_id=?`).get(conversation, project, user));
  }

  update({ id, projectId, userId, title, messages } = {}) {
    const conversation = required(id, "conversation ID");
    const project = required(projectId, "project ID");
    const user = required(userId, "user ID");
    const existing = this.get({ id: conversation, projectId: project, userId: user });
    if (!existing) return null;
    const nextTitle = title === undefined ? existing.title : title;
    const nextMessages = messages === undefined ? existing.messages : normalizeMessages(messages);
    if (typeof nextTitle !== "string" || !nextTitle.trim() || nextTitle.trim().length > MAX_TITLE) {
      throw new AiConversationStoreError("Conversation title is invalid.", "INVALID_AI_CONVERSATION_TITLE");
    }
    const timestamp = this.now();
    this.db.prepare(`UPDATE ai_conversations SET title=?,messages_json=?,updated_at=?
      WHERE id=? AND project_id=? AND user_id=?`).run(
      nextTitle.trim(), JSON.stringify(nextMessages), timestamp, conversation, project, user
    );
    return this.get({ id: conversation, projectId: project, userId: user });
  }

  delete({ id, projectId, userId } = {}) {
    const conversation = required(id, "conversation ID");
    const project = required(projectId, "project ID");
    const user = required(userId, "user ID");
    return this.db.prepare("DELETE FROM ai_conversations WHERE id=? AND project_id=? AND user_id=?")
      .run(conversation, project, user).changes === 1;
  }

  close() { this.db.close(); }
}
