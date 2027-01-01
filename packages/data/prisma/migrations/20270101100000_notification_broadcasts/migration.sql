CREATE TABLE "platform"."NotificationBroadcast" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "destination" TEXT,
    "audienceKind" TEXT NOT NULL,
    "recipientUserIds" TEXT[],
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "sentAt" TIMESTAMPTZ(6),
    CONSTRAINT "NotificationBroadcast_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "NotificationBroadcast_tenantId_workspaceId_sentAt_idx"
    ON "platform"."NotificationBroadcast"("tenantId", "workspaceId", "sentAt" DESC);

-- New tenants receive this from the permission catalog. Existing Owner and Admin roles get it here.
-- Explicit denials and custom roles stay unchanged.
INSERT INTO identity."RolePermissionGrant" ("id", "tenantId", "roleId", "permissionKey", "effect")
SELECT
  gen_random_uuid()::text,
  role."tenantId",
  role."id",
  'notifications.broadcast',
  'ALLOW'::identity."PermissionEffect"
FROM identity."Role" AS role
WHERE role."isSystem"
  AND role."scope" = 'TENANT'
  AND role."systemKey" IN ('OWNER', 'ADMIN')
  AND role."tenantId" IS NOT NULL
ON CONFLICT ("tenantId", "roleId", "permissionKey") DO NOTHING;
