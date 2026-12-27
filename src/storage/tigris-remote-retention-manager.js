/*
 * BALABASE TIGRIS REMOTE BACKUP RETENTION
 * Version: 1.1.0
 * Retains complete file-snapshot groups; deletion is confirmed and revalidated.
 * FOR THE GLORY OF YAHUAH
 */
const validPrefix = value => typeof value === "string" && /^(database\/[a-z][a-z0-9-]{0,63}\/|file-snapshots\/)$/.test(value);
function groupsFor(objects, prefix) {
  const groups = new Map();
  for (const item of objects) {
    if (!item?.key?.startsWith(prefix) || item.key.endsWith("/") || !item.lastModified || !Number.isFinite(Date.parse(item.lastModified))) continue;
    const id = prefix === "file-snapshots/" ? item.key.slice(prefix.length).split("/")[0] : item.key;
    if (!id || id.includes("..")) continue;
    const group = groups.get(id) ?? { id, latestAt: 0, objects: [] };
    group.latestAt = Math.max(group.latestAt, Date.parse(item.lastModified));
    group.objects.push(item);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a,b) => b.latestAt - a.latestAt || a.id.localeCompare(b.id));
}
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
    const groups = groupsFor(objects, prefix), protectedGroups = groups.slice(0, keepLast).map(group => group.id);
    const protectedSet = new Set(protectedGroups), cutoff = now.getTime() - maxAgeDays * 86400000;
    const candidates = groups.filter(group => !protectedSet.has(group.id) && group.latestAt < cutoff)
      .flatMap(group => group.objects.map(item => ({ key: item.key, lastModified: item.lastModified, sizeBytes: item.sizeBytes, groupId: group.id })));
    return { provider: "tigris", prefix, listedGroupCount: groups.length, keepLast, maxAgeDays, cutoff: new Date(cutoff).toISOString(), protectedGroups, candidates, plannedAt: now.toISOString() };
  }
  async apply(plan, options = {}) {
    if (!plan || plan.provider !== "tigris" || !validPrefix(plan.prefix) || !Array.isArray(plan.candidates) || !Array.isArray(plan.protectedGroups)) throw new TypeError("A valid Tigris retention plan is required.");
    if (options.confirm !== true) return { success: false, dryRun: true, deleted: [], message: "Deletion not performed. Set confirm:true after reviewing the plan." };
    if (!Number.isSafeInteger(plan.keepLast) || plan.keepLast < 1 || !Number.isSafeInteger(plan.maxAgeDays) || plan.maxAgeDays < 1) throw new TypeError("Retention plan policy is invalid.");
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Retention clock is invalid.");
    const current = await this.objectStorage.listAllObjects({ prefix: plan.prefix, maxObjects: 10000 });
    const groups = groupsFor(current, plan.prefix), protectedNow = new Set(groups.slice(0, plan.keepLast).map(group => group.id));
    const cutoff = now.getTime() - plan.maxAgeDays * 86400000;
    const currentByKey = new Map(current.map(item => [item.key, item]));
    const candidateGroups = new Set(plan.candidates.map(item => item?.groupId).filter(Boolean));
    const deletableGroups = new Set(groups.filter(group => candidateGroups.has(group.id) && !protectedNow.has(group.id) && group.latestAt < cutoff).map(group => group.id));
    const deleted = [];
    for (const candidate of plan.candidates) {
      if (!candidate || typeof candidate.key !== "string" || !candidate.key.startsWith(plan.prefix) || candidate.key.includes("..")) throw new Error("Retention plan contains an unsafe deletion key.");
      if (!deletableGroups.has(candidate.groupId) || !currentByKey.has(candidate.key)) continue;
      await this.objectStorage.deleteObject({ key: candidate.key });
      deleted.push(candidate.key);
    }
    return { success: true, dryRun: false, deleted, skipped: plan.candidates.length - deleted.length };
  }
}
