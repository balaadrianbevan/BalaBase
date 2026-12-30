#!/usr/bin/env node

import { verifyR2BucketLock } from "../src/security/r2-bucket-lock-verifier.js";

const result = await verifyR2BucketLock();
console.log(JSON.stringify(result, null, 2));
if (process.argv.includes("--strict") && result.status !== "verified") process.exitCode = 1;
