import assert from "node:assert/strict";
import test from "node:test";
import { validateR2AuditAccessPolicy } from "./r2-audit-access-policy.js";

const bucketArn = "arn:aws:s3:::balabase-audit";
const writerPrincipal = "arn:aws:iam::123456789012:role/balabase-audit-writer";
const policy = {
  Version: "2012-10-17",
  Statement: [
    { Effect: "Allow", Principal: { AWS: writerPrincipal }, Action: ["s3:GetObject", "s3:PutObject"], Resource: `${bucketArn}/security-audit/anchors/*` },
    { Effect: "Allow", Principal: { AWS: writerPrincipal }, Action: "s3:ListBucket", Resource: bucketArn }
  ]
};

test("accepts only the scoped audit-anchor writer policy", () => {
  assert.equal(validateR2AuditAccessPolicy(policy, { bucketArn, writerPrincipal }).valid, true);
});

test("rejects delete, ACL, wildcard and administrative permissions", () => {
  for (const action of ["s3:DeleteObject", "s3:PutObjectAcl", "s3:*", "*"]) {
    const changed = structuredClone(policy);
    changed.Statement[0].Action.push(action);
    assert.equal(validateR2AuditAccessPolicy(changed, { bucketArn, writerPrincipal }).valid, false, action);
  }
});

test("rejects wildcard principal and broader object resources", () => {
  const wildcardPrincipal = structuredClone(policy);
  wildcardPrincipal.Statement[0].Principal.AWS = "*";
  assert.equal(validateR2AuditAccessPolicy(wildcardPrincipal, { bucketArn, writerPrincipal }).valid, false);
  const broadResource = structuredClone(policy);
  broadResource.Statement[0].Resource = `${bucketArn}/*`;
  assert.equal(validateR2AuditAccessPolicy(broadResource, { bucketArn, writerPrincipal }).valid, false);
});

test("rejects extra statements and wrong bucket identity", () => {
  const extra = structuredClone(policy);
  extra.Statement.push({ Effect: "Allow", Principal: { AWS: writerPrincipal }, Action: "s3:DeleteObject", Resource: "*" });
  assert.equal(validateR2AuditAccessPolicy(extra, { bucketArn, writerPrincipal }).valid, false);
  assert.equal(validateR2AuditAccessPolicy(policy, { bucketArn: "arn:aws:s3:::other", writerPrincipal }).valid, false);
});
