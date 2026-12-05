-- Default finance roles retain journal and period access on established ledgers.
-- Existing explicit denials and custom-role grants stay in place.
WITH ledger_tenants AS (
  SELECT "tenantId" FROM accounting."AccountingSettings"
  UNION
  SELECT workspace."tenantId"
  FROM platform."Workspace" AS workspace
  JOIN accounting."AccountingSettings" AS settings ON settings."tenantId" = workspace."id"
  WHERE workspace."deletedAt" IS NULL
)
INSERT INTO identity."RolePermissionGrant" ("id", "tenantId", "roleId", "permissionKey", "effect")
SELECT
  gen_random_uuid()::text,
  role."tenantId",
  role."id",
  permission."key",
  'ALLOW'::identity."PermissionEffect"
FROM identity."Role" AS role
JOIN ledger_tenants ON ledger_tenants."tenantId" = role."tenantId"
JOIN identity."RolePermissionGrant" AS grant_record
  ON grant_record."tenantId" = role."tenantId"
  AND grant_record."roleId" = role."id"
  AND grant_record."permissionKey" = 'accounting.ledger.manage'
  AND grant_record."effect" = 'ALLOW'
CROSS JOIN (
  VALUES ('accounting.ledger.post'), ('accounting.period.manage')
) AS permission("key")
WHERE role."isSystem"
  AND role."scope" = 'TENANT'
  AND role."systemKey" IN ('OWNER', 'ADMIN', 'ACCOUNTANT')
ON CONFLICT ("tenantId", "roleId", "permissionKey") DO NOTHING;
