/*
 * BALABASE TIGRIS REMOTE BACKUP RETENTION
 * Version: 1.0.1
 * Deletion is disabled unless explicitly confirmed and revalidated.
 * FOR THE GLORY OF YAHUAH
 */
const validPrefix = value => typeof value === "string" && /^(database\/[a-z][a-z0-9-]{0,63}\/|file-snapshots\/)$/.test(value);
export class TigrisRemoteRetentionManager {
  constructor(options = {}) {
    if (!options.objectStorage || typeof options.objectStorage.listAllObjects !== "function" || typeof options.objectStorage.deleteObject !== "function") throw new TypeError("A Tigris object storage provider with listing and deletion is required.");
    this.objectStorage = options.objectStorage;
    this.clock = options.clock ?? (() => new Date());
  }
  async plan(options = {}) {
    const prefix = options.prefix;
    if (!validPrefix(prefix)) throw new TypeError("Retention prefix must target one database target or file-snapshots.");
    const keepLast = options.keepLast ?? 10, maxAgeDays = options.maxAgeDays ?? 30;
    if (!Number.isSafeInteger(keepLast) || keepLast < 1) throw new TypeError("keepLast must be a positive integer.");
    if (!Number.isSafeInteger(maxAgeDays) || maxAgeDays < 1) throw new TypeError("maxAgeDays must be a positive integer.");
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Retention clock is invalid.");
    const objects = await this.objectStorage.listAllObjects({ prefix, maxObjects: options.maxObjects ?? 10000 });
    const snapshots = objects.filter(item => item.key && item.key.startsWith(prefix) && !item.key.endsWith("/") && item.lastModified && Number.isFinite(Date.parse(item.lastModified)))
      .sort((a,b) => Date.parse(b.lastModified) - Date.parse(a.lastModified) || a.key.localeCompare(b.key));
    const protectedKeys = new Set(snapshots.slice(0, keepLast).map(item => item.key));
    const cutoff = now.getTime() - maxAgeDays * 86400000;
    const candidates = snapshots.filter(item => !protectedKeys.has(item.key) && Date.parse(item.lastModified) < cutoff);
    return { provider: "tigris", prefix, listedCount: snapshots.length, keepLast, maxAgeDays, cutoff: new Date(cutoff).toISOString(), protectedKeys: [...protectedKeys], candidates: candidates.map(item => ({ key: item.key, lastModified: item.lastModified, sizeBytes: item.sizeBytes })), plannedAt: now.toISOString() };
  }
  async apply(plan, options = {}) {
    if (!plan || plan.provider !== "tigris" || !validPrefix(plan.prefix) || !Array.isArray(plan.candidates) || !Array.isArray(plan.protectedKeys)) throw new TypeError("A valid Tigris retention plan is required.");
    if (options.confirm !== true) return { success: false, dryRun: true, deleted: [], message: "Deletion not performed. Set confirm:true after reviewing the plan." };
    if (!Number.isSafeInteger(plan.keepLast) || plan.keepLast < 1 || !Number.isSafeInteger(plan.maxAgeDays) || plan.maxAgeDays < 1) throw new TypeError("Retention plan policy is invalid.");
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Retention clock is invalid.");
    const current = await this.objectStorage.listAllObjects({ prefix: plan.prefix, maxObjects: 10000 });
    const currentSnapshots = current.filter(item => item.key && item.key.startsWith(plan.prefix) && !item.key.endsWith("/") && item.lastModified && Number.isFinite(Date.parse(item.lastModified)))
      .sort((a,b) => Date.parse(b.lastModified) - Date.parse(a.lastModified) || a.key.localeCompare(b.key));
    const protectedNow = new Set(currentSnapshots.slice(0, plan.keepLast).map(item => item.key));
    const cutoff = now.getTime() - plan.maxAgeDays * 86400000;
    const currentByKey = new Map(currentSnapshots.map(item => [item.key, item]));
    const deleted = [];
    for (const candidate of plan.candidates) {
      const currentItem = candidate && currentByKey.get(candidate.key);
      if (!currentItem || protectedNow.has(candidate.key) || Date.parse(currentItem.lastModified) >= cutoff) continue;
      if (typeof candidate.key !== "string" || !candidate.key.startsWith(plan.prefix) || candidate.key.includes("..")) throw new Error("Retention plan contains an unsafe deletion key.");
      await this.objectStorage.deleteObject({ key: candidate.key });
      deleted.push(candidate.key);
    }
    return { success: true, dryRun: false, deleted, skipped: plan.candidates.length - deleted.length };
  }
}
