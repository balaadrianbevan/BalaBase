import { BalaBaseAuthenticationSystem } from "./authentication-system.js";

let system;
try {
  const options = JSON.parse(process.env.BALABASE_AUTH_WORKER_CONFIG || "{}");
  const token = process.env.BALABASE_AUTH_WORKER_TOKEN;
  system = new BalaBaseAuthenticationSystem(options);
  if (typeof token !== "string" || !token) {
    throw new Error("A refresh token is required by the test worker.");
  }
  process.send?.({ ready: true });
  process.on("message", async message => {
    if (message?.type !== "renew") return;
    let result;
    try {
      const renewed = await system.renewSessionFromRefresh(token, {
        deviceName: "cross-process-refresh-test"
      });
      result = { status: "renewed", sessionId: renewed.session.sessionId };
    } catch (error) {
      result = { status: "rejected", code: error.code || "UNEXPECTED_ERROR" };
    }
    process.send?.(result, () => {
      try { system.close(); } finally { process.disconnect?.(); }
    });
  });
} catch (error) {
  process.send?.({ ready: false, error: error.message }, () => {
    try { system?.close(); } finally { process.disconnect?.(); }
  });
}
