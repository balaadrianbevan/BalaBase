import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const checklist = readFileSync(new URL("../docs/PHASE2-INDEPENDENT-SECURITY-REVIEW.md", import.meta.url), "utf8");
const evidence = readFileSync(new URL("../docs/PHASE2-SECURITY-REVIEW-EVIDENCE-INDEX.md", import.meta.url), "utf8");

test("independent security review package requires exact commit, reviewer independence and signed conclusion", () => {
  for (const phrase of ["Exact repository:", "Exact commit SHA reviewed:", "Independence/conflict-of-interest statement:", "Required conclusion", "Reviewer signature/identity:"]) {
    assert.ok(checklist.includes(phrase) || evidence.includes(phrase), `Missing review evidence field: ${phrase}`);
  }
  assert.match(checklist, /NOT A COMPLETED REVIEW/);
  assert.match(evidence, /NOT AN AUDIT OR APPROVAL/);
});

test("evidence index covers the six requested engineering workstreams and external evidence boundaries", () => {
  for (const phrase of ["MFA backup", "PostgreSQL", "Immutable audit", "replacement-host", "staging E2E", "Independent security review"]) {
    assert.ok(evidence.toLowerCase().includes(phrase.toLowerCase()), `Missing evidence area: ${phrase}`);
  }
  assert.match(evidence, /Local mocks and CI do not prove live provider configuration/);
});
