/*
 * BALABASE ACKNOWLEDGEMENT RECONCILER
 * Version: 1.0.0
 *
 * Assesses provider acknowledgements against outbox state.
 * Does not automatically resend notifications.
 *
 * Copyright (c) 2026 BALABASE
 * FOR THE GLORY OF YAHUAH
 */

export class DatabaseRestoreRecoveryAcknowledgementReconciler {
  reconcile(options = {}) {
    const {
      notification,
      evidence = []
    } = options;

    if (!notification ||
        typeof notification.id !== "string") {
      throw new TypeError("Valid notification is required");
    }

    if (!Array.isArray(evidence)) {
      throw new TypeError("evidence must be an array");
    }

    const matching = evidence.filter(
      item =>
        item &&
        item.notificationId === notification.id
    );

    const acknowledgements = matching.filter(
      item => item.type === "provider-acknowledged"
    );

    const rejections = matching.filter(
      item => item.type === "provider-rejected"
    );

    let assessment = "no-provider-acknowledgement";

    if (acknowledgements.length > 0) {
      assessment =
        notification.status === "sent"
          ? "acknowledgement-consistent"
          : "acknowledgement-requires-review";
    }

    if (
      acknowledgements.length > 0 &&
      rejections.length > 0
    ) {
      assessment = "conflicting-provider-evidence";
    }

    return {
      notificationId: notification.id,
      currentStatus: notification.status,
      assessment,
      acknowledged: acknowledgements.length > 0,
      rejected: rejections.length > 0,
      acknowledgementCount: acknowledgements.length,
      rejectionCount: rejections.length,
      automaticActionTaken: false,
      assessedAt: Date.now()
    };
  }
}
