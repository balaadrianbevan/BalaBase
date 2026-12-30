const ALLOWED_ACTIONS = new Set(["s3:GetObject", "s3:PutObject", "s3:ListBucket"]);

export function validateR2AuditAccessPolicy(policy, { bucketArn, writerPrincipal } = {}) {
  if (!policy || typeof policy !== "object" || !Array.isArray(policy.Statement) ||
      typeof bucketArn !== "string" || !bucketArn.startsWith("arn:") ||
      typeof writerPrincipal !== "string" || !writerPrincipal.startsWith("arn:")) {
    return { valid: false, reason: "A policy, exact bucket ARN, and scoped writer principal are required." };
  }
  const statements = policy.Statement;
  if (statements.length !== 2) {
    return { valid: false, reason: "The audit policy must contain exactly two narrowly scoped allow statements." };
  }
  const objectArn = `${bucketArn}/security-audit/anchors/*`;
  const normalized = statements.map(statement => ({
    effect: statement?.Effect,
    principal: statement?.Principal?.AWS,
    actions: Array.isArray(statement?.Action) ? statement.Action : [statement?.Action],
    resources: Array.isArray(statement?.Resource) ? statement.Resource : [statement?.Resource]
  }));
  if (normalized.some(item => item.effect !== "Allow" || item.principal !== writerPrincipal ||
      item.actions.some(action => !ALLOWED_ACTIONS.has(action)))) {
    return { valid: false, reason: "Only the named writer principal and approved S3 actions may be allowed." };
  }
  const bucketStatement = normalized.find(item =>
    item.actions.length === 1 && item.actions[0] === "s3:ListBucket");
  const objectStatement = normalized.find(item =>
    item.actions.length === 2 && item.actions.includes("s3:GetObject") && item.actions.includes("s3:PutObject"));
  if (!bucketStatement || bucketStatement.resources.length !== 1 ||
      bucketStatement.resources[0] !== bucketArn ||
      !objectStatement || objectStatement.resources.length !== 1 ||
      objectStatement.resources[0] !== objectArn) {
    return { valid: false, reason: "List and object permissions must be restricted to the audit bucket and anchor prefix." };
  }
  return { valid: true, reason: "Policy is narrowly scoped to list the bucket and read/create audit-anchor objects; delete and administrative actions are absent." };
}
