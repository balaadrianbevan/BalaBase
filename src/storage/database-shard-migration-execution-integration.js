
/*
 * BALABASE DATABASE SHARD MIGRATION EXECUTION INTEGRATION
 * Module: Coordinated Execution and Durable Outcome Receipts
 * Version: 1.1.1
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 *
 * SECURITY:
 * - Persistent execution claim required.
 * - Fencing ownership exposed to executor.
 * - External outcome persistence before release.
 * - Durable coordinator completion receipt.
 * - Atomic receipt and claim release.
 * - Failed persistence leaves claim active.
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
      typeof coordinator.release !== "function" ||
      typeof coordinator.getCompletion !== "function"
    ) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "A valid durable execution coordinator is required.",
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

  async execute({
    planId,
    ownerId,
    context = {}
  } = {}) {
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
      // Preserve the semantic conflict code across this integration
      // boundary so callers can distinguish an active claim from
      // infrastructure or persistence failures.
      if (error?.code === "EXECUTION_ALREADY_CLAIMED") {
        throw new DatabaseShardMigrationExecutionIntegrationError(
          "Another execution process already owns this migration.",
          "EXECUTION_ALREADY_CLAIMED",
          error
        );
      }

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

    /*
     * A failed execution is recorded as uncertain because an
     * error does not necessarily prove that no destination
     * changes were committed.
     */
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

    /*
     * Step 1:
     * Persist the external outcome while the execution claim
     * remains active.
     */
    try {
      await this.persistOutcome(outcome);
    } catch (error) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Outcome persistence failed. The execution claim remains active.",
        "OUTCOME_PERSISTENCE_FAILED",
        error
      );
    }

    /*
     * Step 2:
     * Write the coordinator's durable completion receipt and
     * remove the active claim in one SQLite transaction.
     *
     * IMPORTANT:
     * Pass the actual outcome object, never a boolean flag.
     */
    try {
      this.coordinator.release({
        ...ownership,
        outcome
      });
    } catch (error) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Outcome was externally persisted, but the coordinator receipt could not be committed. The claim remains active.",
        "CLAIM_RELEASE_FAILED",
        error
      );
    }

    /*
     * Step 3:
     * Verify the durable receipt after the transaction.
     */
    let receipt;

    try {
      receipt = this.coordinator.getCompletion(
        planId,
        claim.fencingToken
      );
    } catch (error) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "Could not verify the coordinator completion receipt.",
        "COMPLETION_RECEIPT_VERIFICATION_FAILED",
        error
      );
    }

    if (
      !receipt ||
      receipt.planId !== planId ||
      receipt.ownerId !== ownerId ||
      receipt.fencingToken !== claim.fencingToken ||
      receipt.outcomeStatus !== outcome.status
    ) {
      throw new DatabaseShardMigrationExecutionIntegrationError(
        "The durable completion receipt did not match the execution.",
        "COMPLETION_RECEIPT_VERIFICATION_FAILED"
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
      completionReceiptVerified: true,
      claimReleased: true
    };
  }
}
