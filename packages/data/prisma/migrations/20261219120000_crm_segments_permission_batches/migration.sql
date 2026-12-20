-- CreateTable
CREATE TABLE "crm"."CrmEmailPermission" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "basis" VARCHAR(32) NOT NULL,
    "source" VARCHAR(200),
    "grantedAt" TIMESTAMPTZ(6),
    "reason" VARCHAR(500),
    "recordedByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CrmEmailPermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."CrmSegment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "filter" JSONB NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CrmSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."CrmEmailSuppression" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "reason" VARCHAR(32) NOT NULL,
    "source" VARCHAR(200),
    "note" VARCHAR(500),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrmEmailSuppression_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."CrmMailBatch" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "mailboxId" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "segmentName" VARCHAR(120),
    "subject" VARCHAR(300) NOT NULL,
    "text" TEXT,
    "html" TEXT,
    "status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    "ratePerMinute" INTEGER NOT NULL,
    "idempotencyKey" VARCHAR(200) NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CrmMailBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."CrmMailBatchRecipient" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "email" VARCHAR(320),
    "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMPTZ(6),
    "providerMessageId" VARCHAR(255),
    "sentAt" TIMESTAMPTZ(6),
    "lastEventAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "CrmMailBatchRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrmEmailPermission_tenantId_basis_idx" ON "crm"."CrmEmailPermission"("tenantId", "basis");

-- CreateIndex
CREATE UNIQUE INDEX "crm_email_permission_tenant_party" ON "crm"."CrmEmailPermission"("tenantId", "partyId");

-- CreateIndex
CREATE INDEX "CrmSegment_tenantId_workspaceId_createdAt_idx" ON "crm"."CrmSegment"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "crm_segment_tenant_workspace_name" ON "crm"."CrmSegment"("tenantId", "workspaceId", "name");

-- CreateIndex
CREATE INDEX "CrmEmailSuppression_tenantId_workspaceId_createdAt_idx" ON "crm"."CrmEmailSuppression"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "crm_email_suppression_tenant_workspace_email" ON "crm"."CrmEmailSuppression"("tenantId", "workspaceId", "email");

-- CreateIndex
CREATE INDEX "CrmMailBatch_tenantId_workspaceId_createdAt_idx" ON "crm"."CrmMailBatch"("tenantId", "workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "crm_mail_batch_tenant_workspace_key" ON "crm"."CrmMailBatch"("tenantId", "workspaceId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "CrmMailBatchRecipient_tenantId_workspaceId_batchId_status_idx" ON "crm"."CrmMailBatchRecipient"("tenantId", "workspaceId", "batchId", "status");

-- CreateIndex
CREATE INDEX "CrmMailBatchRecipient_providerMessageId_idx" ON "crm"."CrmMailBatchRecipient"("providerMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_mail_batch_recipient_batch_party" ON "crm"."CrmMailBatchRecipient"("batchId", "partyId");

-- AddForeignKey
ALTER TABLE "crm"."CrmMailBatchRecipient" ADD CONSTRAINT "CrmMailBatchRecipient_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "crm"."CrmMailBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
