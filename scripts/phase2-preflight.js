#!/usr/bin/env node

import { inspectPhase2ProviderConfiguration } from "../src/security/phase2-provider-config.js";

const report = inspectPhase2ProviderConfiguration(process.env);
console.log(JSON.stringify(report, null, 2));

if (process.argv.includes("--strict") && report.status !== "configured-not-verified") process.exitCode = 1;
