
/*
 * BALABASE DATABASE SHARD MANAGER
 * Module: Deterministic Database Shard Routing
 * Version: 1.0.0
 * Created: 16 December 2026
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * Purpose:
 * Register database shards and deterministically
 * route user projects to their assigned shard.
 *
 * Architecture:
 * Weighted rendezvous hashing.
 */

import { createHash } from "node:crypto";

export class DatabaseShardManagerError extends Error {
  constructor(message, code = "DATABASE_SHARD_ERROR") {
    super(message);
    this.name = "DatabaseShardManagerError";
    this.code = code;
  }
}

const MAX_SHARDS = 10000;
const MAX_WEIGHT = 1000;

function validateShardId(id) {
  if (
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(id)
  ) {
    throw new DatabaseShardManagerError(
      "Invalid database shard ID.",
      "INVALID_SHARD_ID"
    );
  }

  return id;
}

function validateWeight(weight) {
  if (
    !Number.isSafeInteger(weight) ||
    weight < 1 ||
    weight > MAX_WEIGHT
  ) {
    throw new DatabaseShardManagerError(
      "Shard weight must be an integer between 1 and 1000.",
      "INVALID_SHARD_WEIGHT"
    );
  }

  return weight;
}

function validateTenantId(value, label) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 128
  ) {
    throw new DatabaseShardManagerError(
      `Invalid ${label}.`,
      "INVALID_TENANT_ID"
    );
  }

  return value.trim();
}

function createShardRecord(input) {
  if (!input || typeof input !== "object") {
    throw new DatabaseShardManagerError(
      "Shard configuration is required.",
      "INVALID_SHARD_CONFIGURATION"
    );
  }

  const id = validateShardId(input.id);

  const weight = input.weight === undefined
    ? 1
    : validateWeight(input.weight);

  const enabled = input.enabled === undefined
    ? true
    : input.enabled;

  if (typeof enabled !== "boolean") {
    throw new DatabaseShardManagerError(
      "Shard enabled status must be a boolean.",
      "INVALID_SHARD_STATUS"
    );
  }

  return {
    id,
    weight,
    enabled,
    createdAt: new Date().toISOString()
  };
}

function calculateScore(tenantKey, shard) {
  const digest = createHash("sha256")
    .update(`${tenantKey}:${shard.id}`)
    .digest();

  // Use 53 bits to produce a deterministic value
  // that can safely be represented by JavaScript.
  const integer = Number(
    digest.readBigUInt64BE(0) >> 11n
  );

  const uniform = (integer + 1) /
    (Math.pow(2, 53) + 1);

  // Weighted rendezvous hashing:
  // lower scores have higher selection priority.
  return -Math.log(uniform) / shard.weight;
}

export class DatabaseShardManager {
  constructor(options = {}) {
    if (!options || typeof options !== "object") {
      throw new DatabaseShardManagerError(
        "Invalid shard manager options.",
        "INVALID_MANAGER_OPTIONS"
      );
    }

    this.shards = new Map();

    const initialShards = options.shards || [];

    if (!Array.isArray(initialShards)) {
      throw new DatabaseShardManagerError(
        "Initial shards must be an array.",
        "INVALID_SHARD_LIST"
      );
    }

    if (initialShards.length > MAX_SHARDS) {
      throw new DatabaseShardManagerError(
        "Maximum shard count exceeded.",
        "MAX_SHARDS_EXCEEDED"
      );
    }

    for (const input of initialShards) {
      const shard = createShardRecord(input);

      if (this.shards.has(shard.id)) {
        throw new DatabaseShardManagerError(
          "Duplicate database shard ID.",
          "DUPLICATE_SHARD"
        );
      }

      this.shards.set(shard.id, shard);
    }
  }

  addShard(input) {
    if (this.shards.size >= MAX_SHARDS) {
      throw new DatabaseShardManagerError(
        "Maximum shard count exceeded.",
        "MAX_SHARDS_EXCEEDED"
      );
    }

    const shard = createShardRecord(input);

    if (this.shards.has(shard.id)) {
      throw new DatabaseShardManagerError(
        "Database shard already exists.",
        "DUPLICATE_SHARD"
      );
    }

    this.shards.set(shard.id, shard);

    return this.getShard(shard.id);
  }

  getShard(shardId) {
    const id = validateShardId(shardId);
    const shard = this.shards.get(id);

    if (!shard) {
      return null;
    }

    return Object.freeze({ ...shard });
  }

  listShards() {
    return Array.from(this.shards.values())
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(shard => Object.freeze({ ...shard }));
  }

  setShardEnabled(shardId, enabled) {
    const id = validateShardId(shardId);

    if (typeof enabled !== "boolean") {
      throw new DatabaseShardManagerError(
        "Shard enabled status must be a boolean.",
        "INVALID_SHARD_STATUS"
      );
    }

    const shard = this.shards.get(id);

    if (!shard) {
      throw new DatabaseShardManagerError(
        "Database shard does not exist.",
        "SHARD_NOT_FOUND"
      );
    }

    if (shard.enabled && !enabled) {
      const activeCount = Array.from(
        this.shards.values()
      ).filter(item => item.enabled).length;

      if (activeCount <= 1) {
        throw new DatabaseShardManagerError(
          "Cannot disable the last active database shard.",
          "LAST_ACTIVE_SHARD"
        );
      }
    }

    shard.enabled = enabled;

    return this.getShard(id);
  }

  updateShardWeight(shardId, weight) {
    const id = validateShardId(shardId);
    const validatedWeight = validateWeight(weight);
    const shard = this.shards.get(id);

    if (!shard) {
      throw new DatabaseShardManagerError(
        "Database shard does not exist.",
        "SHARD_NOT_FOUND"
      );
    }

    shard.weight = validatedWeight;

    return this.getShard(id);
  }

  removeShard(shardId) {
    const id = validateShardId(shardId);
    const shard = this.shards.get(id);

    if (!shard) {
      return {
        success: false,
        code: "SHARD_NOT_FOUND"
      };
    }

    if (shard.enabled) {
      const activeCount = Array.from(
        this.shards.values()
      ).filter(item => item.enabled).length;

      if (activeCount <= 1) {
        throw new DatabaseShardManagerError(
          "Cannot remove the last active database shard.",
          "LAST_ACTIVE_SHARD"
        );
      }
    }

    this.shards.delete(id);

    return {
      success: true,
      shardId: id
    };
  }

  resolveShard(input) {
    if (!input || typeof input !== "object") {
      throw new DatabaseShardManagerError(
        "Tenant routing information is required.",
        "INVALID_ROUTING_INPUT"
      );
    }

    const userId = validateTenantId(
      input.userId,
      "user ID"
    );

    const projectId = validateTenantId(
      input.projectId,
      "project ID"
    );

    const activeShards = Array.from(
      this.shards.values()
    ).filter(shard => shard.enabled);

    if (activeShards.length === 0) {
      throw new DatabaseShardManagerError(
        "No active database shards are available.",
        "NO_ACTIVE_SHARDS"
      );
    }

    // Both user and project IDs are part of the
    // routing key to keep tenant routing explicit.
    const tenantKey = JSON.stringify([
      userId,
      projectId
    ]);

    let selectedShard = null;
    let lowestScore = Infinity;

    for (const shard of activeShards) {
      const score = calculateScore(
        tenantKey,
        shard
      );

      if (
        score < lowestScore ||
        (
          score === lowestScore &&
          selectedShard &&
          shard.id < selectedShard.id
        )
      ) {
        lowestScore = score;
        selectedShard = shard;
      }
    }

    return Object.freeze({
      shardId: selectedShard.id,
      userId,
      projectId,
      algorithm: "weighted-rendezvous-v1"
    });
  }

  getStatus() {
    const shards = Array.from(
      this.shards.values()
    );

    const active = shards.filter(
      shard => shard.enabled
    ).length;

    return Object.freeze({
      totalShards: shards.length,
      activeShards: active,
      disabledShards: shards.length - active,
      routingAlgorithm: "weighted-rendezvous-v1",
      ready: active > 0
    });
  }
}
