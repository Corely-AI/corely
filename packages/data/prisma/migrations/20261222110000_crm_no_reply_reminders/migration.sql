CREATE TYPE crm."CrmNoReplyReminderStatus" AS ENUM ('PENDING', 'SENT', 'CANCELED');

CREATE TABLE crm."CrmNoReplyReminder" (
  "tenantId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "recipient" TEXT NOT NULL,
  "partyId" TEXT,
  "ownerUserId" TEXT NOT NULL,
  "sentAt" TIMESTAMPTZ(6) NOT NULL,
  "dueAt" TIMESTAMPTZ(6) NOT NULL,
  "status" crm."CrmNoReplyReminderStatus" NOT NULL DEFAULT 'PENDING',
  "cancelReason" TEXT,
  CONSTRAINT "CrmNoReplyReminder_pkey" PRIMARY KEY ("tenantId", "workspaceId", "leadId")
);

CREATE INDEX "CrmNoReplyReminder_tenantId_leadId_status_idx" ON crm."CrmNoReplyReminder" ("tenantId", "leadId", "status");
CREATE INDEX "CrmNoReplyReminder_tenantId_partyId_status_idx" ON crm."CrmNoReplyReminder" ("tenantId", "partyId", "status");
CREATE INDEX "CrmNoReplyReminder_tenantId_workspaceId_recipient_status_idx" ON crm."CrmNoReplyReminder" ("tenantId", "workspaceId", "recipient", "status");
CREATE INDEX "CrmNoReplyReminder_tenantId_workspaceId_activityId_status_idx" ON crm."CrmNoReplyReminder" ("tenantId", "workspaceId", "activityId", "status");
