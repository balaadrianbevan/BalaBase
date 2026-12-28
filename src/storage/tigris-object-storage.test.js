import test from "node:test";
import assert from "node:assert/strict";
import { TigrisObjectStorage, TigrisObjectStorageError } from "./tigris-object-storage.js";
const config = { endpoint: "https://t3.storage.dev", region: "auto", bucket: "balabase-phase1-backups", accessKeyId: "TESTACCESSKEY", secretAccessKey: "test-secret-only" };
test("signs and uploads objects using S3 Signature Version 4", async () => {
  let request; const storage = new TigrisObjectStorage({ ...config, clock: () => new Date("2026-12-27T10:20:30.000Z"), fetch: async (url, options) => { request = { url: String(url), ...options }; return new Response("", { status: 200 }); } });
  const result = await storage.putObject({ key: "database/core/test.sqlite", body: Buffer.from("synthetic-backup") });
  assert.equal(result.success, true); assert.match(request.headers.authorization, /^AWS4-HMAC-SHA256 Credential=TESTACCESSKEY\//); assert.equal(request.method, "PUT"); assert.match(request.url, /balabase-phase1-backups\/database\/core\/test.sqlite$/);
});
test("downloads objects and calculates a SHA-256 digest", async () => { const storage = new TigrisObjectStorage({ ...config, fetch: async () => new Response("synthetic-backup", { status: 200 }) }); const result = await storage.getObject({ key: "database/test.sqlite" }); assert.equal(result.body.toString(), "synthetic-backup"); assert.equal(result.sizeBytes, 16); assert.match(result.sha256, /^[a-f0-9]{64}$/); });
test("lists objects and signs ListObjectsV2 query parameters", async () => {
  let request; const xml='<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>database/core/a.sqlite</Key><LastModified>2026-12-01T00:00:00.000Z</LastModified><Size>123</Size></Contents></ListBucketResult>';
  const storage=new TigrisObjectStorage({...config,fetch:async(url,options)=>{request={url:String(url),...options};return new Response(xml);}});
  const result=await storage.listObjects({prefix:"database/core/"}); assert.equal(result.objects[0].key,"database/core/a.sqlite"); assert.equal(result.objects[0].sizeBytes,123); assert.match(request.url,/list-type=2/); assert.match(request.headers.authorization,/SignedHeaders=/);
});
test("paginates all remote objects",async()=>{
  let page=0;const storage=new TigrisObjectStorage({...config,fetch:async()=>new Response(page++===0?'<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>next</NextContinuationToken><Contents><Key>database/a.sqlite</Key><LastModified>2026-12-01T00:00:00Z</LastModified><Size>1</Size></Contents></ListBucketResult>':'<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>database/b.sqlite</Key><LastModified>2026-12-02T00:00:00Z</LastModified><Size>2</Size></Contents></ListBucketResult>')});
  const objects=await storage.listAllObjects({prefix:"database/"});assert.deepEqual(objects.map(item=>item.key),["database/a.sqlite","database/b.sqlite"]);
});
test("fails closed when Tigris credentials are missing and preserves local mode",()=>{assert.throws(()=>TigrisObjectStorage.fromEnvironment({BALABASE_BACKUP_STORAGE_PROVIDER:"tigris",BALABASE_TIGRIS_BUCKET:config.bucket,BALABASE_TIGRIS_ACCESS_KEY_ID:config.accessKeyId}),/secret access key is required/i);assert.equal(TigrisObjectStorage.fromEnvironment({BALABASE_BACKUP_STORAGE_PROVIDER:"local"}),null);});
test("rejects unsafe object keys and non-HTTPS endpoints",()=>{const storage=new TigrisObjectStorage(config);assert.throws(()=>storage.objectUrl("../private"),/relative path/);assert.throws(()=>new TigrisObjectStorage({...config,endpoint:"http://example.com"}),/HTTPS/);});
test("reports remote HTTP failures without exposing credentials",async()=>{const storage=new TigrisObjectStorage({...config,fetch:async()=>new Response("",{status:403})});await assert.rejects(storage.putObject({key:"test.bin",body:"x"}),error=>error instanceof TigrisObjectStorageError&&error.status===403&&!/test-secret-only|TESTACCESSKEY/.test(error.message));});

test("decodes XML entities exactly once, including numeric entities", async () => {
  const xml = '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>database/a&amp;lt;b&amp;amp;c-&#x26;-&#38;.sqlite</Key><LastModified>2026-12-01T00:00:00Z</LastModified><Size>1</Size></Contents></ListBucketResult>';
  const storage = new TigrisObjectStorage({
    ...config,
    fetch: async () => new Response(xml)
  });
  const result = await storage.listObjects({ prefix: "database/" });
  assert.equal(result.objects[0].key, "database/a&lt;b&amp;c-&-&.sqlite");
});
