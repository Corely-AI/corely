BEGIN;

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '4s';

-- A canceled concurrent build can leave an invalid index with the correct name.
-- Leave global uniqueness in place until the replacement is enforcing writes.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_index
    WHERE indexrelid = to_regclass('accounting."JournalEntry_tenantId_entryNumber_key"')
      AND indrelid = 'accounting."JournalEntry"'::regclass
      AND indisvalid
      AND indisready
      AND indisunique
  ) THEN
    RAISE EXCEPTION 'A valid tenant journal entry number index is required before cutover';
  END IF;
END
$$;

DROP INDEX accounting."JournalEntry_entryNumber_key";

COMMIT;
