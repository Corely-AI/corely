ALTER TABLE billing."Invoice" ADD COLUMN "documentAmountScale" INTEGER;
ALTER TABLE billing."Invoice" ADD CONSTRAINT "Invoice_document_amount_scale_check"
CHECK ("documentAmountScale" IS NULL OR ("currency" = 'VND' AND "documentAmountScale" = 0)) NOT VALID;
