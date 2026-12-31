
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
export class UserStoreError extends Error { constructor(message,code="USER_STORE_ERROR"){super(message);this.name="UserStoreError";this.code=code;} }
export class SQLiteUserStore {
 constructor(databasePath="./data/balabase-users.sqlite"){
  if(typeof databasePath!=="string"||!databasePath.trim())throw new UserStoreError("A valid database path is required.");
  this.databasePath=databasePath===":memory:"?databasePath:resolve(databasePath);
  if(this.databasePath!==":memory:")mkdirSync(dirname(this.databasePath),{recursive:true,mode:0o700});
  this.db=new DatabaseSync(this.databasePath);this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  this.initialize();if(this.databasePath!==":memory:"){try{chmodSync(this.databasePath,0o600);}catch{}}
 }
 initialize(){
  const cols=this.db.prepare("PRAGMA table_info(users)").all();
  if(!cols.length)this.db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,normalized_email TEXT,phone_number TEXT,normalized_phone_number TEXT,password_hash TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),email_verified_at INTEGER,phone_verified_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL)`);
  else{
   const byName=new Map(cols.map(c=>[c.name,c]));
   if(byName.get("email")?.notnull||byName.get("normalized_email")?.notnull){
    this.db.exec("BEGIN IMMEDIATE");
    try{this.db.exec(`CREATE TABLE users_migrating(id TEXT PRIMARY KEY,email TEXT,normalized_email TEXT,phone_number TEXT,normalized_phone_number TEXT,password_hash TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),email_verified_at INTEGER,phone_verified_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    INSERT INTO users_migrating(id,email,normalized_email,password_hash,status,email_verified_at,created_at,updated_at) SELECT id,email,normalized_email,password_hash,status,email_verified_at,created_at,updated_at FROM users;
    DROP TABLE users;ALTER TABLE users_migrating RENAME TO users;`);this.db.exec("COMMIT");}
    catch(e){try{this.db.exec("ROLLBACK")}catch{}throw e;}
   }else{const have=new Set(cols.map(c=>c.name));for(const [n,t] of [["phone_number","TEXT"],["normalized_phone_number","TEXT"],["phone_verified_at","INTEGER"]])if(!have.has(n))this.db.exec(`ALTER TABLE users ADD COLUMN ${n} ${t}`);}
  }
  this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_email ON users(normalized_email) WHERE normalized_email IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_phone ON users(normalized_phone_number) WHERE normalized_phone_number IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);`);
 }
 normalizeEmail(email){if(typeof email!=="string")throw new UserStoreError("Email must be a string.","INVALID_EMAIL");const n=email.trim().toLowerCase();if(n.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n))throw new UserStoreError("A valid email address is required.","INVALID_EMAIL");return n;}
 normalizePhoneNumber(phone){if(typeof phone!=="string"||phone.length>40)throw new UserStoreError("Use international phone format, e.g. +256700000000.","INVALID_PHONE_NUMBER");const n=phone.trim().replace(/[\s().-]/g,"");if(!/^\+[1-9]\d{7,14}$/.test(n))throw new UserStoreError("Use international E.164 format with country code, e.g. +256700000000.","INVALID_PHONE_NUMBER");return n;}
 validatePasswordHash(h){if(typeof h!=="string"||!/^balabase-scrypt-v1\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(h))throw new UserStoreError("A valid BalaBase password hash is required.","INVALID_PASSWORD_HASH");}
 publicUser(r){if(!r)return null;return{id:r.id,email:r.email??null,phoneNumber:r.phone_number??null,status:r.status,emailVerified:r.email_verified_at!==null,emailVerifiedAt:r.email_verified_at??null,phoneVerified:r.phone_verified_at!==null,phoneVerifiedAt:r.phone_verified_at??null,createdAt:r.created_at,updatedAt:r.updated_at};}
 createUser({email=null,phoneNumber=null,passwordHash}={}){const ne=email==null||email===""?null:this.normalizeEmail(email),np=phoneNumber==null||phoneNumber===""?null:this.normalizePhoneNumber(phoneNumber);if(!ne&&!np)throw new UserStoreError("An email address or phone number is required.","CONTACT_REQUIRED");this.validatePasswordHash(passwordHash);const now=Date.now(),id=randomUUID();try{this.db.prepare("INSERT INTO users(id,email,normalized_email,phone_number,normalized_phone_number,password_hash,status,created_at,updated_at) VALUES(?,?,?,?,?,?,'active',?,?)").run(id,ne?email.trim():null,ne,np,np,passwordHash,now,now);}catch(e){if(String(e.message).includes("UNIQUE constraint failed")){if(np&&this.getUserByPhone(np))throw new UserStoreError("An account with this phone number already exists.","PHONE_ALREADY_EXISTS");throw new UserStoreError("An account with this email already exists.","EMAIL_ALREADY_EXISTS");}throw e;}return this.getUserById(id);}
 getUserById(id){if(typeof id!=="string"||!id.trim())throw new UserStoreError("A valid user ID is required.","INVALID_USER_ID");return this.publicUser(this.db.prepare("SELECT * FROM users WHERE id=?").get(id));}
 getUserByEmail(email){return this.publicUser(this.db.prepare("SELECT * FROM users WHERE normalized_email=?").get(this.normalizeEmail(email)));}
 getUserByPhone(phone){return this.publicUser(this.db.prepare("SELECT * FROM users WHERE normalized_phone_number=?").get(this.normalizePhoneNumber(phone)));}
 getCredentialByEmail(email){return this.db.prepare("SELECT id,email,phone_number,password_hash,status,email_verified_at,phone_verified_at FROM users WHERE normalized_email=?").get(this.normalizeEmail(email))||null;}
 getCredentialByPhone(phone){return this.db.prepare("SELECT id,email,phone_number,password_hash,status,email_verified_at,phone_verified_at FROM users WHERE normalized_phone_number=?").get(this.normalizePhoneNumber(phone))||null;}
 updatePasswordHash(id,h){this.validatePasswordHash(h);const r=this.db.prepare("UPDATE users SET password_hash=?,updated_at=? WHERE id=?").run(h,Date.now(),id);if(Number(r.changes)!==1)throw new UserStoreError("User account was not found.","USER_NOT_FOUND");return this.getUserById(id);}
 updateStatus(id,status){if(!["active","disabled"].includes(status))throw new UserStoreError("Status must be active or disabled.","INVALID_STATUS");const r=this.db.prepare("UPDATE users SET status=?,updated_at=? WHERE id=?").run(status,Date.now(),id);if(Number(r.changes)!==1)throw new UserStoreError("User account was not found.","USER_NOT_FOUND");return this.getUserById(id);}
 verifyEmail(id){if(typeof id!=="string"||!id.trim()||id.length>256)throw new UserStoreError("A valid user ID is required.","INVALID_USER_ID");const now=Date.now(),r=this.db.prepare("UPDATE users SET email_verified_at=?,updated_at=? WHERE id=? AND status='active' AND email_verified_at IS NULL").run(now,now,id);if(Number(r.changes)===1)return this.getUserById(id);const u=this.getUserById(id);if(!u)throw new UserStoreError("User account was not found.","USER_NOT_FOUND");if(u.status!=="active")throw new UserStoreError("Only active accounts can verify an email address.","USER_NOT_ACTIVE");if(u.emailVerified)return u;throw new UserStoreError("Email verification could not be completed.","EMAIL_VERIFICATION_FAILED");}
 verifyPhoneNumber(id){if(typeof id!=="string"||!id.trim()||id.length>256)throw new UserStoreError("A valid user ID is required.","INVALID_USER_ID");const now=Date.now(),r=this.db.prepare("UPDATE users SET phone_verified_at=?,updated_at=? WHERE id=? AND status='active' AND normalized_phone_number IS NOT NULL AND phone_verified_at IS NULL").run(now,now,id);if(Number(r.changes)===1)return this.getUserById(id);const u=this.getUserById(id);if(!u)throw new UserStoreError("User account was not found.","USER_NOT_FOUND");if(u.status!=="active"||!u.phoneNumber)throw new UserStoreError("An active account with a phone number is required.","PHONE_VERIFICATION_FAILED");if(u.phoneVerified)return u;throw new UserStoreError("Phone verification could not be completed.","PHONE_VERIFICATION_FAILED");}
 deleteUser(id){return Number(this.db.prepare("DELETE FROM users WHERE id=?").run(id).changes)===1;}
 checkConnection(){return this.db.prepare("SELECT 1 AS connected").get()?.connected===1;}
 close(){this.db.close();}
}
