ALTER TABLE crm."Lead" ADD COLUMN "convertedCompanyId" TEXT;
UPDATE crm."Lead" AS lead SET "convertedCompanyId" = deal."companyId"
FROM crm."Deal" AS deal
JOIN crm."Party" AS company ON company.id = deal."companyId" AND company.kind = 'ORGANIZATION'
WHERE lead."convertedDealId" = deal.id AND lead."tenantId" = deal."tenantId"
  AND company."tenantId" = lead."tenantId";
