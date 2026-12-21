ALTER TYPE crm."LeadStatus" ADD VALUE 'CONTACTED';
ALTER TYPE crm."LeadStatus" ADD VALUE 'CONNECTED';

ALTER TABLE crm."Activity" ADD COLUMN "outreachWorkspaceId" TEXT;
ALTER TABLE crm."Lead" ADD COLUMN "firstOutreachAt" TIMESTAMPTZ(6);
