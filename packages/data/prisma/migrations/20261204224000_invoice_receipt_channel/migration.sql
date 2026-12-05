CREATE TYPE "billing"."InvoiceReceiptChannel" AS ENUM ('cash', 'bank');

ALTER TABLE "billing"."InvoicePayment"
ADD COLUMN "receiptChannel" "billing"."InvoiceReceiptChannel";
