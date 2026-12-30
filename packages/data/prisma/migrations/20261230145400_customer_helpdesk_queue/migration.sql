ALTER TABLE "crm"."Issue"
  ADD COLUMN "supportKind" TEXT,
  ADD COLUMN "supportChannel" TEXT,
  ADD COLUMN "supportContactEmail" TEXT,
  ADD COLUMN "supportContactName" TEXT;

ALTER TABLE "crm"."Issue"
  ADD CONSTRAINT "Issue_customer_support_shape_check"
  CHECK (
    (
      "supportKind" IS NULL
      AND "supportChannel" IS NULL
      AND "supportContactEmail" IS NULL
      AND "supportContactName" IS NULL
    )
    OR (
      "supportKind" IS NOT NULL AND "supportKind" = 'CUSTOMER'
      AND "supportCategory" IS NOT NULL
      AND "workspaceId" IS NOT NULL
      AND "reporterUserId" IS NULL
      AND "supportContactEmail" IS NOT NULL
      AND "supportChannel" IS NOT NULL
      AND "supportChannel" IN ('MANUAL', 'EMAIL')
    )
  );

CREATE INDEX "Issue_tenantId_workspaceId_supportKind_status_idx"
  ON "crm"."Issue"("tenantId", "workspaceId", "supportKind", "status");
