ALTER TABLE "billing"."Invoice"
    ADD COLUMN "serviceDateStart" DATE,
    ADD COLUMN "serviceDateEnd" DATE,
    ADD CONSTRAINT "Invoice_service_period_check" CHECK (
        ("serviceDateStart" IS NULL AND "serviceDateEnd" IS NULL)
        OR (
            "serviceDateStart" IS NOT NULL
            AND "serviceDateEnd" IS NOT NULL
            AND "serviceDateStart" <= "serviceDateEnd"
        )
    );
