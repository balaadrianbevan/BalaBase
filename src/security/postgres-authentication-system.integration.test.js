import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {Pool} from "pg";
import {BalaBaseAuthenticationSystem} from "./authentication-system.js";
import {PostgresUserStore,PostgresSessionStore,PostgresProjectStore} from "./postgres-platform-stores.js";
import {PERMISSIONS} from "./permissions.js";
const connectionString=process.env.BALABASE_TEST_POSTGRES_URL;
const enabled=process.env.CI==="true"&&process.env.BALABASE_RUN_POSTGRES_INTEGRATION==="true"&&typeof connectionString==="string"&&connectionString.length>0;
test("authentication, trusted sessions and project authorization run on injected PostgreSQL stores",{skip:enabled?false:"Disposable CI PostgreSQL service is not enabled."},async t=>{
 const parsed=new URL(connectionString);
 if(decodeURIComponent(parsed.pathname)!=="/balabase_test"||!["postgres","localhost","127.0.0.1"].includes(parsed.hostname))throw new Error("Only the local disposable balabase_test database is permitted.");
 const pool=new Pool({connectionString,max:4,connectionTimeoutMillis:5000});
 const schemaName="bb_auth_"+randomUUID().replaceAll("-","");
 const system=new BalaBaseAuthenticationSystem({
  userStore:new PostgresUserStore({pool,schemaName}),
  sessionStore:new PostgresSessionStore({pool,schemaName}),
  projectStore:new PostgresProjectStore({pool,schemaName})
 });
 t.after(async()=>{try{system.close();await pool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);}finally{await pool.end();}});
 const registered=await system.registration.register({email:"postgres-auth@example.test",password:"A-secure-test-password-2026"});
 assert.equal(registered.success,true);
 const loggedIn=await system.login.login({email:"POSTGRES-AUTH@example.test",password:"A-secure-test-password-2026"});
 assert.equal(loggedIn.success,true);
 assert.ok(loggedIn.session.token);
 const context=await system.securityContextAuthenticator.authenticateSession(loggedIn.session.token);
 const project=await system.projectStore.createProject({name:"PostgreSQL auth integration",ownerUserId:registered.user.id});
 const access=await system.projectAuthorization.requireAccess({securityContext:context,projectId:project.id,permission:PERMISSIONS.DATABASE_RESTORE});
 assert.equal(access.authorized,true);
 assert.equal(access.role,"owner");
 const health=await system.checkConnection();
 assert.equal(health.success,true);
 await system.logout.logout(loggedIn.session.token);
 assert.equal(await system.sessionManager.validateSession(loggedIn.session.token),null);

 const secondLogin=await system.login.login({email:"postgres-auth@example.test",password:"A-secure-test-password-2026"});
 assert.equal(secondLogin.success,true);
 assert.ok(await system.sessionManager.validateSession(secondLogin.session.token));
 assert.equal(await system.userStore.deleteUser(registered.user.id),true);
 assert.equal(await system.sessionManager.validateSession(secondLogin.session.token),null);
});
