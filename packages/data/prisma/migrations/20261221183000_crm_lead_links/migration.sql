ALTER TABLE crm."Lead" ADD COLUMN "title" TEXT, ADD COLUMN "personId" TEXT,
 ADD COLUMN "companyId" TEXT, ADD COLUMN "linkVersion" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "Lead_tenantId_personId_idx" ON crm."Lead" ("tenantId", "personId");
CREATE INDEX "Lead_tenantId_companyId_idx" ON crm."Lead" ("tenantId", "companyId");
CREATE INDEX "Lead_tenantId_convertedPartyId_idx" ON crm."Lead" ("tenantId", "convertedPartyId");
CREATE INDEX "Lead_tenantId_convertedCompanyId_idx" ON crm."Lead" ("tenantId", "convertedCompanyId");
