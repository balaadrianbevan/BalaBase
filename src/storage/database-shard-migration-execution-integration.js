
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION INTEGRATION
 * Module: Coordinated Execution and Durable Outcome Handling
 * Version: 1.0.0
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Persistent execution claim required.
 * - Fencing ownership exposed to executor.
 * - Outcome persistence required before release.
 * - Failed outcome persistence leaves claim active.
 * - No automatic takeover or migration replay.
 */

import {
  DatabaseShardMigrationExecutionCoordinatorError
} from "./database-shard-migration-execution-coordinator.js";

export class DatabaseShardMigrationExecutionIntegrationError
  extends Error {
  constructor(message, code = "EXECUTION_INTEGRATION_ERROR", cause) {
    super(message, cause ? { cause } : undefined);
    this.name =
      "DatabaseShardMigrationExecutionIntegrationError";
    this.code = code;
  }
}

function validId(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 256;
}

export class DatabaseShardMigrationExecutionIntegration {
  constructor({
    coordinator,
    execute,
    persistOutcome
  } = {}) {
    if (
      !coordinator ||
      typeof coordinator.acquire !== "function" ||
      typeof coordinator.assertOwnership !== "function" ||
      typeof coordinator.release !== "function"
    ) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "A valid execution coordinator is required.",
        "INVALID_COORDINATOR"
      );
    }

    if (typeof execute !== "function") {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "An execution callback is required.",
        "INVALID_EXECUTOR"
      );
    }

    if (typeof persistOutcome !== "function") {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "A durable outcome persistence callback is required.",
        "INVALID_OUTCOME_PERSISTENCE"
      );
    }

    this.coordinator = coordinator;
    this.executeOperation = execute;
    this.persistOutcome = persistOutcome;
  }

  async execute({ planId, ownerId, context = {} } = {}) {
    if (!validId(planId) || !validId(ownerId)) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Valid plan and owner IDs are required.",
        "INVALID_EXECUTION_IDENTITY"
      );
    }

    let claim;

    try {
      claim = this.coordinator.acquire({
        planId,
        ownerId
      });
    } catch (error) {
      if (
        error instanceof
        DatabaseShardMigrationExecutionCoordinatorError
      ) {
        throw error;
      }

      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Could not acquire migration execution ownership.",
        "CLAIM_ACQUISITION_FAILED",
        error
      );
    }

    const ownership = Object.freeze({
      planId: claim.planId,
      ownerId: claim.ownerId,
      fencingToken: claim.fencingToken
    });

    const assertOwnership = () =>
      this.coordinator.assertOwnership(ownership);

    let result;
    let executionError;

    try {
      assertOwnership();

      result = await this.executeOperation({
        ...context,
        ...ownership,
        assertOwnership
      });

      assertOwnership();
    } catch (error) {
      executionError = error;
    }

    const outcome = executionError
      ? {
          planId,
          ownerId,
          fencingToken: claim.fencingToken,
          status: "FAILED_OR_UNCERTAIN",
          error: {
            name: executionError.name ?? "Error",
            code: executionError.code ?? "EXECUTION_FAILED",
            message: String(
              executionError.message ?? "Execution failed."
            ).slice(0, 1000)
          },
          recordedAt: new Date().toISOString()
        }
      : {
          planId,
          ownerId,
          fencingToken: claim.fencingToken,
          status: "EXECUTION_RETURNED",
          result,
          recordedAt: new Date().toISOString()
        };

    try {
      await this.persistOutcome(outcome);
    } catch (error) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Execution outcome persistence failed. The persistent claim remains active.",
        "OUTCOME_PERSISTENCE_FAILED",
        error
      );
    }

    try {
      this.coordinator.release({
        ...ownership,
        outcomePersisted: true
      });
    } catch (error) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Outcome was persisted, but execution ownership could not be released.",
        "CLAIM_RELEASE_FAILED",
        error
      );
    }

    if (executionError) {
      throw executionError;
    }

    return {
      planId,
      ownerId,
      fencingToken: claim.fencingToken,
      result,
      outcomePersisted: true,
      claimReleased: true
    };
  }
}
