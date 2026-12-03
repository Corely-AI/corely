-- Assign existing deals to the virtual default pipeline without changing their stage IDs.
ALTER TABLE "crm"."Deal"
  ADD COLUMN "pipelineId" TEXT NOT NULL DEFAULT 'default',
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "Deal_tenantId_pipelineId_stageId_idx"
  ON "crm"."Deal"("tenantId", "pipelineId", "stageId");

CREATE TABLE "crm"."DealPipeline" (
  "tenantId" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "stages" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "isArchived" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "DealPipeline_pkey" PRIMARY KEY ("tenantId", "id")
);

-- Give the new permission to existing system administrators who already manage deals.
INSERT INTO "identity"."RolePermissionGrant" ("id", "tenantId", "roleId", "permissionKey", "effect")
SELECT gen_random_uuid()::text, role."tenantId", role."id", 'crm.pipelines.manage', 'ALLOW'
FROM "identity"."Role" AS role
JOIN "identity"."RolePermissionGrant" AS existing
  ON existing."roleId" = role."id" AND existing."tenantId" = role."tenantId"
WHERE role."isSystem" = TRUE AND role."systemKey" IN ('OWNER', 'ADMIN')
  AND existing."permissionKey" = 'crm.deals.manage' AND existing."effect" = 'ALLOW'
ON CONFLICT ("tenantId", "roleId", "permissionKey") DO NOTHING;
