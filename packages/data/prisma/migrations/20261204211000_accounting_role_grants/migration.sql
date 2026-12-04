-- Accounting adds RBAC checks to the existing ledger routes. Keep access for
-- the default finance roles of tenants already using Accounting.
INSERT INTO identity."RolePermissionGrant" ("id", "tenantId", "roleId", "permissionKey", "effect")
SELECT
  gen_random_uuid()::text,
  role."tenantId",
  role."id",
  permission."key",
  'ALLOW'::identity."PermissionEffect"
FROM identity."Role" AS role
JOIN accounting."AccountingSettings" AS settings ON settings."tenantId" = role."tenantId"
CROSS JOIN (
  VALUES
    ('accounting.ledger.read'),
    ('accounting.ledger.manage'),
    ('accounting.setup.manage'),
    ('accounting.opening.approve')
) AS permission("key")
WHERE role."isSystem"
  AND role."scope" = 'TENANT'
  AND role."systemKey" IN ('OWNER', 'ADMIN', 'ACCOUNTANT')
ON CONFLICT ("tenantId", "roleId", "permissionKey") DO NOTHING;
