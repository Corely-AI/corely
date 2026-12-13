-- Additive: Corely Helpdesk support tickets reuse the Issues tables (#294).
-- Existing rows keep a NULL category, version 0 and INTERNAL comments, which is how every
-- comment was already treated (operator-only notes).
ALTER TABLE "crm"."Issue"
  ADD COLUMN "supportCategory" TEXT,
  ADD COLUMN "supportClockStartedAt" TIMESTAMPTZ(6),
  ADD COLUMN "supportResponseDueAt" TIMESTAMPTZ(6),
  ADD COLUMN "supportRespondedAt" TIMESTAMPTZ(6),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "crm"."IssueComment"
  ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'INTERNAL';

CREATE INDEX "Issue_tenantId_workspaceId_supportCategory_status_idx"
  ON "crm"."Issue"("tenantId", "workspaceId", "supportCategory", "status");
