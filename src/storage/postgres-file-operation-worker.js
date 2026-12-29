import { randomUUID } from "node:crypto";
/*
 * BALABASE POSTGRESQL FILE OPERATION OUTBOX WORKER
 * Durable file deletion and quota-release processing.
 * FOR THE GLORY OF YAHUAH
 */
const validSchema=value=>typeof value==="string"&&/^[a-z][a-z0-9_]{0,62}$/.test(value);
const ident=value=>`"${value}"`;
export class PostgresFileOperationWorker {
  constructor({pool,schemaName="balabase",deleteStoredObject,quota,pollIntervalMs=5000,leaseMs=30000,batchSize=10}={}) {
    if(!pool||typeof pool.connect!=="function"||typeof pool.query!=="function")throw new TypeError("A PostgreSQL pool is required.");
    if(!validSchema(schemaName))throw new TypeError("Invalid PostgreSQL schema name.");
    if(typeof deleteStoredObject!=="function")throw new TypeError("A stored-object deletion function is required.");
    if(!quota||typeof quota.releaseStorage!=="function")throw new TypeError("A quota release store is required.");
    for(const [name,value] of Object.entries({pollIntervalMs,leaseMs,batchSize}))
      if(!Number.isSafeInteger(value)||value<1)throw new TypeError(`Invalid ${name}.`);
    this.pool=pool;this.schema=ident(schemaName);this.deleteStoredObject=deleteStoredObject;this.quota=quota;
    this.pollIntervalMs=pollIntervalMs;this.leaseMs=leaseMs;this.batchSize=batchSize;
    this.running=false;this.closed=false;this.timer=null;
  }
  async claimBatch() {
    const client=await this.pool.connect();
    const leaseToken=randomUUID();
    try {
      await client.query("BEGIN");
      const result=await client.query(`WITH candidates AS (
        SELECT id FROM ${this.schema}."file_operation_outbox"
        WHERE (status='pending' AND available_at<=NOW()) OR (status='processing' AND lease_until<=NOW())
        ORDER BY available_at,created_at,id FOR UPDATE SKIP LOCKED LIMIT $1
      ) UPDATE ${this.schema}."file_operation_outbox" AS jobs
        SET status='processing',attempts=jobs.attempts+1,lease_token=$3,
          lease_until=NOW()+($2::bigint * INTERVAL '1 millisecond')
        FROM candidates WHERE jobs.id=candidates.id
        RETURNING jobs.id,jobs.owner_id,jobs.project_id,jobs.file_id,jobs.stored_name,jobs.size,jobs.release_quota,jobs.reservation_id,jobs.attempts,jobs.lease_token`,
      [this.batchSize,this.leaseMs,leaseToken]);
      await client.query("COMMIT");return result.rows;
    }catch(error){try{await client.query("ROLLBACK");}catch{}throw error;}
    finally{client.release();}
  }
  async complete(job) {
    const result=await this.pool.query(`UPDATE ${this.schema}."file_operation_outbox"
      SET status='completed',lease_until=NULL,last_error=NULL,completed_at=NOW()
      WHERE id=$1 AND status='processing' AND lease_token=$2`,[job.id,job.lease_token]);
    return {success:result.rowCount===1,stale:result.rowCount!==1};
  }
  async retry(job,error) {
    const delayMs=Math.min(3600000,1000*(2**Math.min(Math.max(1,job.attempts)-1,12)));
    await this.pool.query(`UPDATE ${this.schema}."file_operation_outbox"
      SET status='pending',lease_until=NULL,available_at=NOW()+($2::bigint * INTERVAL '1 millisecond'),
        last_error=$3 WHERE id=$1 AND status='processing' AND lease_token=$4`,
    [job.id,delayMs,String(error?.message||"File cleanup failed.").slice(0,1000),job.lease_token]);
  }
  async processBatch() {
    if(this.closed)throw new Error("File operation worker is closed.");
    if(this.running)return{success:true,skipped:true,processed:0};
    this.running=true;
    try {
      const jobs=await this.claimBatch();
      const outcomes=await Promise.all(jobs.map(async job=>{
        try{
          await this.deleteStoredObject(job.stored_name);
          if(job.reservation_id) {
            if(typeof this.quota.rollbackUpload!=="function") throw new Error("Reservation-aware quota rollback is unavailable.");
            const result=await this.quota.rollbackUpload({reservationId:job.reservation_id,operationId:job.id});
            if(result?.success!==true) throw new Error("Reservation-aware rollback was not confirmed.");
          } else if(job.release_quota!==false) {
            const released=await this.quota.releaseStorage({ownerId:job.owner_id,projectId:job.project_id,
              size:Number(job.size),operationId:job.id});
            if(released?.success!==true)throw new Error("Idempotent quota release was not confirmed.");
          }
          await this.complete(job);return "completed";
        }catch(error){await this.retry(job,error);return "failed";}
      }));
      const completed=outcomes.filter(value=>value==="completed").length;
      const failed=outcomes.length-completed;
      return{success:failed===0,claimed:jobs.length,completed,failed};
    }finally{this.running=false;}
  }
  start() {
    if(this.closed)throw new Error("File operation worker is closed.");
    if(this.timer)return;
    const poll=async()=>{if(this.closed)return;try{await this.processBatch();}catch(error){this.onError?.(error);}
      if(!this.closed){this.timer=setTimeout(poll,this.pollIntervalMs);this.timer.unref?.();}};
    this.timer=setTimeout(poll,0);this.timer.unref?.();
  }
  async close() {
    this.closed=true;if(this.timer)clearTimeout(this.timer);this.timer=null;
    while(this.running)await new Promise(resolve=>setTimeout(resolve,10));
  }
}
