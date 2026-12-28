/*
 * BALABASE TIGRIS REMOTE BACKUP RETENTION
 * Version: 1.2.0
 * Revalidates complete backup groups before deletion.
 * FOR THE GLORY OF YAHUAH
 */
const validPrefix = value => typeof value === "string" && /^(database\/[a-z][a-z0-9-]{0,63}\/|file-snapshots\/)$/.test(value);
const groupIdFor = (key, prefix) => prefix === "file-snapshots/" ? key.slice(prefix.length).split("/")[0] : key;
function groupsFor(objects, prefix) {
  const groups = new Map();
  for (const item of objects) {
    if (!item || typeof item.key !== "string" || !item.key.startsWith(prefix) || item.key.endsWith("/") || item.key.includes("..") || typeof item.lastModified !== "string" || !Number.isFinite(Date.parse(item.lastModified)) || !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes < 0) continue;
    const id = groupIdFor(item.key, prefix);
    if (!id || id.includes("..")) continue;
    const group = groups.get(id) ?? { id, latestAt: 0, objects: [] };
    group.latestAt = Math.max(group.latestAt, Date.parse(item.lastModified));
    group.objects.push(item); groups.set(id, group);
  }
  return [...groups.values()].sort((a,b) => b.latestAt-a.latestAt || a.id.localeCompare(b.id));
}
export class TigrisRemoteRetentionManager {
  constructor(options = {}) {
    if (!options.objectStorage || typeof options.objectStorage.listAllObjects !== "function" || typeof options.objectStorage.deleteObject !== "function") throw new TypeError("A Tigris object storage provider with listing and deletion is required.");
    this.objectStorage = options.objectStorage; this.clock = options.clock ?? (() => new Date()); this.maxObjects = options.maxObjects ?? 10000;
    if (!Number.isSafeInteger(this.maxObjects) || this.maxObjects < 1 || this.maxObjects > 1000000) throw new TypeError("maxObjects must be between 1 and 1000000.");
  }
  async plan(options = {}) {
    const prefix = options.prefix;
    if (!validPrefix(prefix)) throw new TypeError("Retention prefix must target one database target or file-snapshots.");
    const keepLast = options.keepLast ?? 10, maxAgeDays = options.maxAgeDays ?? 30;
    if (!Number.isSafeInteger(keepLast) || keepLast < 1) throw new TypeError("keepLast must be a positive integer.");
    if (!Number.isSafeInteger(maxAgeDays) || maxAgeDays < 1) throw new TypeError("maxAgeDays must be a positive integer.");
    const now = this.clock(); if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new TypeError("Retention clock is invalid.");
    const objects = await this.objectStorage.listAllObjects({prefix,maxObjects:this.maxObjects});
    const groups = groupsFor(objects,prefix), protectedGroups = groups.slice(0,keepLast).map(group=>group.id), protectedSet = new Set(protectedGroups);
    const cutoff = now.getTime()-maxAgeDays*86400000;
    const candidates = groups.filter(group=>!protectedSet.has(group.id)&&group.latestAt<cutoff).flatMap(group=>group.objects.map(item=>({key:item.key,lastModified:item.lastModified,sizeBytes:item.sizeBytes,groupId:group.id})));
    return {provider:"tigris",prefix,listedGroupCount:groups.length,keepLast,maxAgeDays,cutoff:new Date(cutoff).toISOString(),protectedGroups,candidates,plannedAt:now.toISOString()};
  }
  async apply(plan, options = {}) {
    if (!plan || plan.provider!=="tigris" || !validPrefix(plan.prefix) || !Array.isArray(plan.candidates) || !Array.isArray(plan.protectedGroups)) throw new TypeError("A valid Tigris retention plan is required.");
    if (options.confirm!==true) return {success:false,dryRun:true,deleted:[],message:"Deletion not performed. Set confirm:true after reviewing the plan."};
    if (!Number.isSafeInteger(plan.keepLast)||plan.keepLast<1||!Number.isSafeInteger(plan.maxAgeDays)||plan.maxAgeDays<1) throw new TypeError("Retention plan policy is invalid.");
    const now=this.clock(); if (!(now instanceof Date)||!Number.isFinite(now.getTime())) throw new TypeError("Retention clock is invalid.");
    const cutoff=now.getTime()-plan.maxAgeDays*86400000, byKey=new Map();
    for (const item of plan.candidates) {
      if (!item || typeof item.key!=="string" || !item.key.startsWith(plan.prefix) || item.key.includes("..") || item.groupId!==groupIdFor(item.key,plan.prefix) || typeof item.lastModified!=="string" || !Number.isFinite(Date.parse(item.lastModified)) || !Number.isSafeInteger(item.sizeBytes) || item.sizeBytes<0 || byKey.has(item.key)) throw new Error("Retention plan contains an invalid or duplicate deletion candidate.");
      byKey.set(item.key,item);
    }
    const requestedGroups=new Set([...byKey.values()].map(item=>item.groupId)), deleted=[], skippedGroups=[];
    for (const groupId of requestedGroups) {
      const current=await this.objectStorage.listAllObjects({prefix:plan.prefix,maxObjects:this.maxObjects});
      const groups=groupsFor(current,plan.prefix), protectedNow=new Set(groups.slice(0,plan.keepLast).map(group=>group.id)), group=groups.find(item=>item.id===groupId);
      if (!group || protectedNow.has(groupId) || group.latestAt>=cutoff) { skippedGroups.push(groupId); continue; }
      const planned=[...byKey.values()].filter(item=>item.groupId===groupId), plannedKeys=new Set(planned.map(item=>item.key));
      const unchanged=planned.length===group.objects.length && group.objects.every(remote=>{const item=byKey.get(remote.key);return plannedKeys.has(remote.key)&&item.lastModified===remote.lastModified&&item.sizeBytes===remote.sizeBytes;});
      if (!unchanged) { skippedGroups.push(groupId); continue; }
      for (const item of planned) { await this.objectStorage.deleteObject({key:item.key}); deleted.push(item.key); }
    }
    return {success:true,dryRun:false,deleted,skipped:plan.candidates.length-deleted.length,skippedGroups};
  }
}
