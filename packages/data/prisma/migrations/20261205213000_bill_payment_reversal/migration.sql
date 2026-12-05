-- Purchasing corrects a recorded bill payment on a statutory ledger by reversing its journal.
-- The payment row stays for the audit trail; reversed payments no longer count as paid.
ALTER TABLE "commerce"."BillPayment"
  ADD COLUMN "reversedAt" TIMESTAMPTZ(6),
  ADD COLUMN "reversalJournalEntryId" TEXT,
  ADD COLUMN "reversalReason" VARCHAR(300);
