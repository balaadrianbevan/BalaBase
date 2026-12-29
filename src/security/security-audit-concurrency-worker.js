import { parentPort, workerData } from "node:worker_threads";
import { SQLiteSecurityAuditStore } from "./security-audit-store.js";

let store;
try {
  store = new SQLiteSecurityAuditStore(workerData.databasePath);
  for (let index = 0; index < workerData.count; index += 1) {
    store.record({
      eventType: "auth.login.succeeded",
      userId: workerData.userId,
      requestId: `${workerData.workerId}-${index}`,
      details: { method: "password" }
    });
  }
  store.close();
  store = null;
  parentPort.postMessage({ success: true, count: workerData.count });
} catch (error) {
  try { store?.close(); } catch {}
  parentPort.postMessage({ success: false, error: error.message });
  process.exitCode = 1;
}
