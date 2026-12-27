
/*
 * BALABASE INDEPENDENT AUTHENTICATION ENGINE
 * Module: Password Security and Session Tokens
 * Version: 1.0.0
 * Created: 15 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Runtime: Node.js
 * Cryptography: Node.js built-in crypto module
 *
 * IMPORTANT:
 * This module must only run on a trusted backend server.
 * Never expose password hashes or session secrets to browsers.
 */

import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash
} from "node:crypto";

import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

const PASSWORD_SETTINGS = Object.freeze({
  saltLength: 16,
  keyLength: 64,
  cost: 32768,
  blockSize: 8,
  parallelization: 1,
  maxMemory: 64 * 1024 * 1024,
  minimumLength: 12,
  maximumLength: 1024
});

const HASH_VERSION = "balabase-scrypt-v1";

function validatePassword(password) {
  if (typeof password !== "string") {
    throw new TypeError("Password must be a string.");
  }

  if (
    password.length < PASSWORD_SETTINGS.minimumLength ||
    password.length > PASSWORD_SETTINGS.maximumLength
  ) {
    throw new Error(
      `Password must contain between ${PASSWORD_SETTINGS.minimumLength} and ${PASSWORD_SETTINGS.maximumLength} characters.`
    );
  }
}

function derivePasswordKey(password, salt) {
  return scrypt(
    password,
    salt,
    PASSWORD_SETTINGS.keyLength,
    {
      N: PASSWORD_SETTINGS.cost,
      r: PASSWORD_SETTINGS.blockSize,
      p: PASSWORD_SETTINGS.parallelization,
      maxmem: PASSWORD_SETTINGS.maxMemory
    }
  );
}

/**
 * Hash a password using a unique random salt.
 *
 * Store the returned string in the private user database.
 * Never store the original password.
 */
export async function hashPassword(password) {
  validatePassword(password);

  const salt = randomBytes(PASSWORD_SETTINGS.saltLength);

  const key = await derivePasswordKey(password, salt);

  return [
    HASH_VERSION,
    salt.toString("hex"),
    key.toString("hex")
  ].join("$");
}

/**
 * Verify a password against a previously stored password hash.
 */
export async function verifyPassword(password, storedHash) {
  if (
    typeof password !== "string" ||
    typeof storedHash !== "string"
  ) {
    return false;
  }

  const parts = storedHash.split("$");

  if (
    parts.length !== 3 ||
    parts[0] !== HASH_VERSION ||
    !/^[a-f0-9]{32}$/i.test(parts[1]) ||
    !/^[a-f0-9]{128}$/i.test(parts[2])
  ) {
    return false;
  }

  const salt = Buffer.from(parts[1], "hex");
  const expectedKey = Buffer.from(parts[2], "hex");

  try {
    const actualKey = await derivePasswordKey(password, salt);

    return timingSafeEqual(actualKey, expectedKey);
  } catch {
    return false;
  }
}

/**
 * Generate a cryptographically random session token.
 *
 * The raw token is returned once to the caller.
 * Only its hash should be stored in the database.
 */
export function generateSessionToken() {
  return randomBytes(32).toString("base64url");
}

/**
 * Hash a session token before database storage.
 */
export function hashSessionToken(token) {
  if (
    typeof token !== "string" ||
    token.length < 32 ||
    token.length > 256
  ) {
    throw new TypeError("Invalid session token.");
  }

  return createHash("sha256")
    .update(token, "utf8")
    .digest("hex");
}

/**
 * Generate a unique identifier for an authentication operation.
 */
export function generateAuthenticationId() {
  return randomBytes(16).toString("hex");
}

export const AUTHENTICATION_CONFIG = Object.freeze({
  algorithm: "scrypt",
  hashVersion: HASH_VERSION,
  passwordMinimumLength: PASSWORD_SETTINGS.minimumLength,
  passwordMaximumLength: PASSWORD_SETTINGS.maximumLength,
  sessionTokenBytes: 32
});
