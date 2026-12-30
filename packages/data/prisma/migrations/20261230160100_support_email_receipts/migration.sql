CREATE TYPE "crm"."SupportEmailReceiptStatus" AS ENUM (
    'PENDING', 'PAUSED', 'FAILED', 'QUARANTINED', 'APPLIED', 'DISMISSED'
);

CREATE TABLE "crm"."SupportEmailReceipt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "providerEmailId" TEXT NOT NULL,
    "status" "crm"."SupportEmailReceiptStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "released" BOOLEAN NOT NULL DEFAULT false,
    "payload" JSONB,
    "ticketId" TEXT,
    "originalMessage" BOOLEAN NOT NULL DEFAULT false,
    "receivedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SupportEmailReceipt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportEmailReceipt_ticketId_fkey" FOREIGN KEY ("ticketId")
        REFERENCES "crm"."Issue"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SupportEmailReceipt_providerEmailId_key"
    ON "crm"."SupportEmailReceipt"("providerEmailId");
CREATE INDEX "SupportEmailReceipt_tenantId_workspaceId_status_receivedAt__idx"
    ON "crm"."SupportEmailReceipt"("tenantId", "workspaceId", "status", "receivedAt", "id");
CREATE INDEX "SupportEmailReceipt_tenantId_workspaceId_ticketId_received_idx"
    ON "crm"."SupportEmailReceipt"("tenantId", "workspaceId", "ticketId", "receivedAt", "id");

CREATE TABLE "crm"."SupportEmailThreadReference" (
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    CONSTRAINT "SupportEmailThreadReference_pkey" PRIMARY KEY ("tenantId", "workspaceId", "messageId"),
    CONSTRAINT "SupportEmailThreadReference_ticketId_fkey" FOREIGN KEY ("ticketId")
        REFERENCES "crm"."Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SupportEmailThreadReference_tenantId_workspaceId_ticketId_idx"
    ON "crm"."SupportEmailThreadReference"("tenantId", "workspaceId", "ticketId");
