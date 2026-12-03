ALTER TABLE crm."Deal" ADD COLUMN "boardPosition" INTEGER NOT NULL DEFAULT 0;
WITH positions AS (
  SELECT id, row_number() OVER (
    PARTITION BY "tenantId", "pipelineId", "stageId" ORDER BY "createdAt" DESC, id
  ) - 1 AS position FROM crm."Deal"
)
UPDATE crm."Deal" AS deal SET "boardPosition" = positions.position
FROM positions WHERE positions.id = deal.id;
CREATE INDEX "Deal_board_order_idx" ON crm."Deal" ("tenantId", "pipelineId", "stageId", "boardPosition", id);
