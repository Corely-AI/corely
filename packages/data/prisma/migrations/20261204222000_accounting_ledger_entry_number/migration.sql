-- Keep this migration to one statement so PostgreSQL can build the index concurrently.
CREATE UNIQUE INDEX CONCURRENTLY "JournalEntry_tenantId_entryNumber_key"
  ON accounting."JournalEntry" ("tenantId", "entryNumber");
