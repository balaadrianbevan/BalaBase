import { parentPort, workerData } from "node:worker_threads";
import { SQLiteRefreshTokenStore } from "./refresh-token-store.js";

const store = new SQLiteRefreshTokenStore(workerData.databasePath);
parentPort.postMessage({ ready: true });
parentPort.once("message", () => {
  try {
    const result = store.rotate({
      currentHash: workerData.currentHash,
      nextHash: workerData.nextHash,
      now: new Date().toISOString(),
      nextExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    });
    parentPort.postMessage(result);
  } catch (error) {
    parentPort.postMessage({ status: "error", error: error.message });
  } finally {
    store.close();
  }
});
