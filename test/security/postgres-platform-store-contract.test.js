import test from "node:test";
import assert from "node:assert/strict";
import {PostgresUserStore,PostgresSessionStore,PostgresProjectStore} from "../../src/security/postgres-platform-stores.js";
test("all PostgreSQL platform stores reject invalid pools",()=>{
 assert.throws(()=>new PostgresUserStore({pool:{query(){}}}),TypeError);
 assert.throws(()=>new PostgresSessionStore({pool:{query(){}}}),TypeError);
 assert.throws(()=>new PostgresProjectStore({pool:{query(){}}}),TypeError);
});
test("all PostgreSQL platform stores reject unsafe schema identifiers",()=>{
 const pool={query:async()=>({rows:[],rowCount:0}),connect:async()=>({query:async()=>({rows:[],rowCount:0}),release(){}})};
 assert.throws(()=>new PostgresUserStore({pool,schemaName:'bad";drop'}),TypeError);
 assert.throws(()=>new PostgresSessionStore({pool,schemaName:'bad";drop'}),TypeError);
 assert.throws(()=>new PostgresProjectStore({pool,schemaName:'bad";drop'}),TypeError);
});
