-- Additive: existing sessions keep using the hold stored with their checkout.
ALTER TABLE "crm"."CoachingSession" ADD COLUMN "bookingHoldId" TEXT;

CREATE INDEX "CoachingSession_tenantId_bookingHoldId_idx"
  ON "crm"."CoachingSession"("tenantId", "bookingHoldId");
