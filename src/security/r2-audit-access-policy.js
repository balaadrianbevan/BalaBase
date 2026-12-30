const ALLOWED_ACTIONS = new Set(["s3:GetObject", "s3:PutObject", "s3:ListBucket"]);
const ALLOWED_STATEMENT_FIELDS = new Set(["Effect", "Principal", "Action", "Resource", "Sid"]);

export function validateR2AuditAccessPolicy(policy, { bucketArn, writerPrincipal } = {}) {
  if (!policy || typeof policy !== "object" || !Array.isArray(policy.Statement) ||
      typeof bucketArn !== "string" || !/^arn:[^:*]+:s3:::[^/]+$/.test(bucketArn) ||
      typeof writerPrincipal !== "string" || !/^arn:[^:*]+:[^:]+::[0-9]{12}:.+$/.test(writerPrincipal)) {
    return { valid: false, reason: "A policy, exact bucket ARN, and scoped writer principal are required." };
  }
  const statements = policy.Statement;
  if (statements.length !== 2) {
    return { valid: false, reason: "The audit policy must contain exactly two narrowly scoped allow statements." };
  }

  const normalized = [];
  for (const statement of statements) {
    if (!statement || typeof statement !== "object" || Array.isArray(statement) ||
        Object.keys(statement).some(key => !ALLOWED_STATEMENT_FIELDS.has(key)) ||
        statement.Effect !== "Allow" ||
        !statement.Principal || typeof statement.Principal !== "object" ||
        Array.isArray(statement.Principal) ||
        Object.keys(statement.Principal).length !== 1 ||
        statement.Principal.AWS !== writerPrincipal) {
      return { valid: false, reason: "Only the named writer principal and the supported least-privilege statement shape may be allowed." };
    }
    const actions = Array.isArray(statement.Action) ? statement.Action : [statement.Action];
    const resources = Array.isArray(statement.Resource) ? statement.Resource : [statement.Resource];
    if (actions.some(action => typeof action !== "string" || !ALLOWED_ACTIONS.has(action)) ||
        new Set(actions).size !== actions.length ||
        resources.some(resource => typeof resource !== "string" || !resource.trim()) ||
        new Set(resources).size !== resources.length) {
      return { valid: false, reason: "The policy contains an unsupported action or resource." };
    }
    normalized.push({ actions, resources });
  }

  const objectArn = `${bucketArn}/security-audit/anchors/*`;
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
