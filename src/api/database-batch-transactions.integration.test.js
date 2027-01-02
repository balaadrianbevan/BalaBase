import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQLiteStorageAdapter } from "../storage/sqlite-adapter.js";
import { BalaBaseDatabase } from "../core/database.js";
import { createDatabaseRoutes } from "./database-routes.js";
function makeResponse(){return {statusCode:null,body:null,writeHead(s){this.statusCode=s;},end(v){this.body=v?JSON.parse(v):null;}};}
function makeRequest(url,method="GET",body=null){return {url,method,headers:{cookie:"balabase_session=trusted-session","content-type":"application/json"},async *[Symbol.asyncIterator](){if(body!==null)yield Buffer.from(JSON.stringify(body));}};}
async function send(handler,req){const res=makeResponse();await handler(req,res);return res;}
const directory=mkdtempSync(join(tmpdir(),"balabase-batch-tx-"));let storage;
try{
 storage=new SQLiteStorageAdapter({databasePath:join(directory,"db.sqlite")});
 const database=new BalaBaseDatabase(storage);
 const authenticator={async authenticateSession(token){assert.equal(token,"trusted-session");return Object.freeze({sessionReference:"trusted"});}};
 const calls=[];
 const authorization={async requireAccess(input){calls.push(input);return {authorized:true,ownerId:"owner-1",projectId:input.projectId};}};
 const handler=createDatabaseRoutes({database,securityContextAuthenticator:authenticator,projectAuthorization:authorization});
 const collection=await database.createCollection("owner-1","project-1",{name:"customers",fields:[{name:"name",type:"text"}]});
 const endpoint="/api/database/projects/project-1/transactions";
 const before=database.getWriteTransactionStats().transactionManager;
 const success=await send(handler,makeRequest(endpoint,"POST",{operations:[
  {type:"create",collectionId:collection.id,data:{name:"Ada"}},
  {type:"create",collectionId:collection.id,data:{name:"Grace"}}
 ]}));
 assert.equal(success.statusCode,200);assert.equal(success.body.atomic,true);assert.equal(success.body.count,2);
 assert.equal(database.getWriteTransactionStats().transactionManager.committed,before.committed+1);
 assert.equal((await database.listRecords("owner-1","project-1",collection.id)).length,2);
 assert.equal(calls.at(-1).permission,"record:batch-write");
 const beforeFailure=database.getWriteTransactionStats().transactionManager;
 const failure=await send(handler,makeRequest(endpoint,"POST",{operations:[
  {type:"create",collectionId:collection.id,data:{name:"Rollback"}},
  {type:"update",collectionId:collection.id,recordId:"missing-record",data:{name:"Failure"}}
 ]}));
 assert.equal(failure.statusCode,404);assert.equal(failure.body.code,"RECORD_NOT_FOUND");
 const afterFailure=database.getWriteTransactionStats().transactionManager;
 assert.equal(afterFailure.rolledBack,beforeFailure.rolledBack+1);assert.equal(afterFailure.pending,0);
 assert.equal((await database.listRecords("owner-1","project-1",collection.id)).length,2);
 const contractAwareHandler=createDatabaseRoutes({database,securityContextAuthenticator:authenticator,projectAuthorization:authorization,dataContractStore:{
  getContract(projectId,contractId){return projectId==="project-1"&&contractId==="customer-v1"?{id:contractId,status:"active",schema:{type:"object",required:["name"],properties:{name:{type:"string",minLength:3}},additionalProperties:false}}:null;}
 }});
 const countBeforeContractFailure=(await database.listRecords("owner-1","project-1",collection.id)).length;
 const contractFailure=await send(contractAwareHandler,makeRequest(endpoint,"POST",{operations:[
  {type:"create",collectionId:collection.id,data:{name:"Atomic rollback"}},
  {type:"create",collectionId:collection.id,data:{name:"x"},contractId:"customer-v1"}
 ]}));
 assert.equal(contractFailure.statusCode,422);assert.equal(contractFailure.body.code,"DATA_CONTRACT_VALIDATION_FAILED");
 assert.equal((await database.listRecords("owner-1","project-1",collection.id)).length,countBeforeContractFailure);
 const contractSuccess=await send(contractAwareHandler,makeRequest(endpoint,"POST",{operations:[
  {type:"create",collectionId:collection.id,data:{name:"Mina"},contractId:"customer-v1"}
 ]}));
 assert.equal(contractSuccess.statusCode,200);assert.equal(contractSuccess.body.count,1);
 console.log("PASS: contract failures roll back atomic batches and valid contract writes commit");
 const invalid=await send(handler,makeRequest(endpoint,"POST",{operations:[]}));
 assert.equal(invalid.statusCode,400);assert.equal(invalid.body.code,"INVALID_TRANSACTION_OPERATIONS");
 const deniedHandler=createDatabaseRoutes({database,securityContextAuthenticator:authenticator,projectAuthorization:{async requireAccess(){const e=new Error("Denied");e.name="ProjectAuthorizationError";e.code="PERMISSION_DENIED";throw e;}}});
 const started=database.getWriteTransactionStats().transactionManager.started;
 const denied=await send(deniedHandler,makeRequest(endpoint,"POST",{operations:[{type:"create",collectionId:collection.id,data:{name:"Denied"}}]}));
 assert.equal(denied.statusCode,403);assert.equal(database.getWriteTransactionStats().transactionManager.started,started);
 console.log("PASS: batch writes commit as one atomic transaction");
 console.log("PASS: failed batch rolls back earlier writes");
 console.log("PASS: malformed and unauthorized batches are rejected before writes");
}finally{storage?.close();rmSync(directory,{recursive:true,force:true});}
