ALTER TABLE "commerce"."PurchaseOrderLine"
ADD COLUMN "unitPriceUnset" BOOLEAN NOT NULL DEFAULT false;
