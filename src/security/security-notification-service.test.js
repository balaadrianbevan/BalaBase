import assert from "node:assert/strict";
import { test } from "node:test";
import { BalaBaseSecurityNotificationService } from "./security-notification-service.js";

test("security notifications send allowlisted account events without secret values", async () => {
  const sent = [];
  const service = new BalaBaseSecurityNotificationService({
    userStore: { getUserById(id) { return id === "notify-user" ? { id, email: "user@example.test", status: "active" } : null; } },
    delivery: { async sendSecurityNotification(message) { sent.push(message); } }
  });
  const result = await service.notify({ userId: "notify-user", eventType: "password_changed" });
  assert.equal(result.delivered, true);
  assert.deepEqual(Object.keys(sent[0]).sort(), ["email", "eventType", "occurredAt"]);
  assert.equal(await service.notify({ userId: "notify-user", eventType: "unsupported" }).then(x => x.delivered), false);
});

test("notification delivery failures do not undo account security changes", async () => {
  const service = new BalaBaseSecurityNotificationService({
    userStore: { getUserById: () => ({ email: "user@example.test", status: "active" }) },
    delivery: { async sendSecurityNotification() { throw new Error("provider unavailable"); } }
  });
  assert.deepEqual(
    await service.notify({ userId: "notify-user", eventType: "mfa_disabled" }),
    { success: false, delivered: false }
  );
});
