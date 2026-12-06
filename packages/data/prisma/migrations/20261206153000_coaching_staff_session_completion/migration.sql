-- Assigned coaches still pass the session ownership check at execution time.
INSERT INTO identity."RolePermissionGrant" ("id", "tenantId", "roleId", "permissionKey", "effect")
SELECT
  gen_random_uuid()::text,
  role."tenantId",
  role."id",
  'coaching.sessions.manage',
  'ALLOW'::identity."PermissionEffect"
FROM identity."Role" AS role
WHERE role."isSystem"
  AND role."scope" = 'TENANT'
  AND role."systemKey" = 'STAFF'
  AND role."tenantId" IS NOT NULL
ON CONFLICT ("tenantId", "roleId", "permissionKey") DO NOTHING;
