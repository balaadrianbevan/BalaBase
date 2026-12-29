import { parentPort, workerData } from "node:worker_threads";
import { SQLiteSessionStore } from "./sqlite-session-store.js";

const store = new SQLiteSessionStore(workerData.databasePath);
parentPort.postMessage({ ready: true });
parentPort.once("message", () => {
  try {
    const revoked = store.deleteBySessionId(workerData.userId, workerData.sessionId);
    parentPort.postMessage({ success: true, revoked });
  } catch (error) {
    parentPort.postMessage({ success: false, error: error.message });
  } finally {
    store.close();
  }
});
