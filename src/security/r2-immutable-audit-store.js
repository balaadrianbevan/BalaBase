import {
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";

const PREFIX = "security-audit/anchors/";
const KEY_WIDTH = 20;

function required(env, name) {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Missing required R2 audit setting: ${name}`);
  return value.trim();
}

function validateCheckpoint(value) {
  if (!value || !Number.isSafeInteger(value.sequenceNumber) || value.sequenceNumber < 1 ||
      typeof value.eventHash !== "string" || !/^[a-f0-9]{64}$/.test(value.eventHash)) {
    throw new TypeError("A valid security audit checkpoint is required.");
  }
}

function objectKey(sequenceNumber) {
  return `${PREFIX}${String(sequenceNumber).padStart(KEY_WIDTH, "0")}.json`;
}

async function bodyToString(body) {
  if (!body) throw new Error("The R2 audit object has no response body.");
  if (typeof body.transformToString === "function") return body.transformToString();
  const chunks = [];
  for await (const chunk of body) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

export async function createSecurityAuditAnchorStore({
  env = process.env,
  client = null
} = {}) {
  const accountId = required(env, "BALABASE_R2_ACCOUNT_ID");
  const bucket = required(env, "BALABASE_R2_BUCKET");
  const accessKeyId = required(env, "BALABASE_R2_ACCESS_KEY_ID");
  const secretAccessKey = required(env, "BALABASE_R2_SECRET_ACCESS_KEY");
  const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;
  const s3 = client || new S3Client({
    region: "auto",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey }
  });

  async function getImmutableAnchor(sequenceNumber) {
    if (!Number.isSafeInteger(sequenceNumber) || sequenceNumber < 1) throw new TypeError("A positive audit sequence number is required.");
    try {
      const response = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey(sequenceNumber) }));
      const checkpoint = JSON.parse(await bodyToString(response.Body));
      validateCheckpoint(checkpoint);
      if (checkpoint.sequenceNumber !== sequenceNumber) throw new Error("R2 audit object key and checkpoint sequence differ.");
      return Object.freeze({ sequenceNumber: checkpoint.sequenceNumber, eventHash: checkpoint.eventHash });
    } catch (error) {
      if (error?.name === "NoSuchKey" || error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) return null;
      throw new Error("The immutable R2 audit checkpoint could not be read.");
    }
  }

  async function appendImmutableAnchor(checkpoint) {
    validateCheckpoint(checkpoint);
    try {
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey(checkpoint.sequenceNumber),
        Body: JSON.stringify({ sequenceNumber: checkpoint.sequenceNumber, eventHash: checkpoint.eventHash }),
        ContentType: "application/json",
        IfNoneMatch: "*"
      }));
      return true;
    } catch (error) {
      if (error?.name === "PreconditionFailed" || error?.name === "ConditionalRequestConflict" ||
          error?.$metadata?.httpStatusCode === 412) {
        const existing = await getImmutableAnchor(checkpoint.sequenceNumber);
        if (existing?.eventHash === checkpoint.eventHash) return true;
        const conflict = new Error("An immutable R2 audit checkpoint already exists with different content.");
        conflict.code = "IMMUTABLE_CONFLICT";
        throw conflict;
      }
      throw new Error("The immutable R2 audit checkpoint could not be written.");
    }
  }

  async function getLatestImmutableAnchor() {
    let continuationToken;
    let latestKey = null;
    do {
      let page;
      try {
        page = await s3.send(new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: PREFIX,
          MaxKeys: 1000,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {})
        }));
      } catch {
        throw new Error("The latest immutable R2 audit checkpoint could not be listed.");
      }
      for (const item of page.Contents || []) {
        if (typeof item.Key === "string" && /^security-audit\/anchors\/\d{20}\.json$/.test(item.Key) &&
            (!latestKey || item.Key > latestKey)) latestKey = item.Key;
      }
      continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      if (page.IsTruncated && !continuationToken) throw new Error("R2 returned a truncated audit listing without a continuation token.");
    } while (continuationToken);

    if (!latestKey) return null;
    const sequenceNumber = Number(latestKey.slice(PREFIX.length, -5));
    return getImmutableAnchor(sequenceNumber);
  }

  return Object.freeze({
    appendImmutableAnchor,
    getImmutableAnchor,
    getLatestImmutableAnchor,
    async close() { if (!client) s3.destroy(); }
  });
}
