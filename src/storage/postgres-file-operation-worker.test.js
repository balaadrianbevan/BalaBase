import test from "node:test";
import assert from "node:assert/strict";
import {PostgresFileOperationWorker} from "./postgres-file-operation-worker.js";
function fakePool(jobs){const updates=[];return{updates,async connect(){return{async query(sql,args=[]){
  if(["BEGIN","COMMIT","ROLLBACK"].includes(sql))return{rows:[],rowCount:0};
  if(sql.includes("WITH candidates"))return{rows:jobs.splice(0,args[0]).map(j=>({...j,attempts:(j.attempts||0)+1,lease_token:args[2]}))};
  throw new Error("Unexpected SQL: "+sql);},release(){}};},
  async query(sql,args=[]){updates.push({sql,args});return{rows:[],rowCount:1};}};}
const makeJob=()=>({id:"op-1",owner_id:"owner",project_id:"project",file_id:"file",
  stored_name:"123e4567-e89b-12d3-a456-426614174000.bin",size:"12",release_quota:true});
test("worker deletes bytes, idempotently releases quota, then completes the outbox item",async()=>{
  const calls=[],pool=fakePool([makeJob()]);
  const worker=new PostgresFileOperationWorker({pool,deleteStoredObject:async name=>calls.push(["delete",name]),
    quota:{async releaseStorage(args){calls.push(["quota",args]);return{success:true};}}});
  assert.deepEqual(await worker.processBatch(),{success:true,claimed:1,completed:1,failed:0});
  assert.equal(calls[0][0],"delete");assert.equal(calls[1][1].operationId,"op-1");
  assert.ok(pool.updates.some(x=>x.sql.includes("status='completed'")));await worker.close();
});
test("failed remote deletion remains retryable and does not release quota",async()=>{
  const pool=fakePool([makeJob()]);
  const worker=new PostgresFileOperationWorker({pool,deleteStoredObject:async()=>{throw new Error("remote unavailable");},
    quota:{async releaseStorage(){throw new Error("must not run");}}});
  assert.deepEqual(await worker.processBatch(),{success:false,claimed:1,completed:0,failed:1});
  const retry=pool.updates.find(x=>x.sql.includes("status='pending'"));assert.ok(retry);
  assert.match(retry.args[2],/remote unavailable/);await worker.close();
});
test("overlapping batches cannot process the same worker instance concurrently",async()=>{
  const pool=fakePool([makeJob()]);let release;const wait=new Promise(resolve=>release=resolve);let calls=0;
  const worker=new PostgresFileOperationWorker({pool,deleteStoredObject:async()=>{calls++;await wait;},
    quota:{async releaseStorage(){return{success:true};}}});
  const first=worker.processBatch();await Promise.resolve();
  assert.equal((await worker.processBatch()).skipped,true);release();await first;assert.equal(calls,1);await worker.close();
});

test("rollback deletion removes bytes without releasing an uncommitted reservation",async()=>{
  const calls=[],pool=fakePool([{...makeJob(),release_quota:false}]);
  const worker=new PostgresFileOperationWorker({pool,deleteStoredObject:async()=>calls.push("delete"),
    quota:{async releaseStorage(){calls.push("quota");return{success:true};}}});
  const result=await worker.processBatch();
  assert.equal(result.completed,1);assert.deepEqual(calls,["delete"]);await worker.close();
});
