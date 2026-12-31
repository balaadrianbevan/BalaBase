/*
 * BALABASE SECURITY NOTIFICATIONS
 * Optional trusted delivery adapter for sensitive account-change alerts.
 */
const ALLOWED_NOTIFICATION_EVENTS = new Set([
  "password_changed",
  "password_reset_completed",
  "mfa_enabled",
  "mfa_disabled",
  "device_session_revoked"
]);

export class BalaBaseSecurityNotificationService {
  constructor({ userStore, delivery } = {}) {
    if (!userStore || typeof userStore.getUserById !== "function") {
      throw new TypeError("A valid user store is required.");
    }
    if (!delivery || typeof delivery.sendSecurityNotification !== "function") {
      throw new TypeError("A trusted security notification delivery adapter is required.");
    }
    this.userStore = userStore;
    this.delivery = delivery;
  }

  async notify({ userId, eventType, occurredAt = new Date().toISOString() } = {}) {
    if (typeof userId !== "string" || !userId.trim() || !ALLOWED_NOTIFICATION_EVENTS.has(eventType)) {
      return { success: false, delivered: false };
    }
    const user = await this.userStore.getUserById(userId);
    if (!user || user.status !== "active" || typeof user.email !== "string") {
      return { success: false, delivered: false };
    }
    const message = {
      email: user.email,
      eventType,
      occurredAt: new Date(Date.parse(occurredAt)).toISOString()
    };
    if (!Number.isFinite(Date.parse(message.occurredAt))) {
      throw new TypeError("A valid notification timestamp is required.");
    }
    try {
      await this.delivery.sendSecurityNotification(message);
      return { success: true, delivered: true };
    } catch {
      return { success: false, delivered: false };
    }
  }
}
