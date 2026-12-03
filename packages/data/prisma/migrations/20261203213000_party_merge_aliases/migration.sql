ALTER TABLE crm."Party"
  ADD COLUMN "mergedIntoPartyId" TEXT,
  ADD COLUMN "mergedAt" TIMESTAMPTZ(6),
  ADD COLUMN "mergedByUserId" TEXT;
CREATE UNIQUE INDEX "Party_tenantId_id_key" ON crm."Party"("tenantId", id);
CREATE INDEX "Party_tenantId_mergedIntoPartyId_idx" ON crm."Party"("tenantId", "mergedIntoPartyId");
ALTER TABLE crm."Party" ADD CONSTRAINT "Party_mergedIntoPartyId_tenant_fkey"
  FOREIGN KEY ("tenantId", "mergedIntoPartyId") REFERENCES crm."Party"("tenantId", id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE crm."Party" ADD CONSTRAINT "Party_merge_not_self"
  CHECK ("mergedIntoPartyId" IS NULL OR "mergedIntoPartyId" <> id);
