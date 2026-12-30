-- Keep the existing private Helpdesk shape and allow email-free digital channels.
ALTER TABLE "crm"."Issue"
  DROP CONSTRAINT "Issue_customer_support_shape_check",
  ADD CONSTRAINT "Issue_customer_support_shape_check"
  CHECK (
    (
      "supportKind" IS NULL
      AND "supportChannel" IS NULL
      AND "supportContactEmail" IS NULL
      AND "supportContactName" IS NULL
    )
    OR (
      "supportKind" IS NOT NULL AND "supportKind" = 'CUSTOMER'
      AND "supportCategory" IS NOT NULL
      AND "workspaceId" IS NOT NULL
      AND "reporterUserId" IS NULL
      AND "supportChannel" IS NOT NULL
      AND (
        ("supportChannel" IN ('MANUAL', 'EMAIL') AND "supportContactEmail" IS NOT NULL)
        OR ("supportChannel" IN ('WEB_CHAT', 'MOBILE') AND "supportContactEmail" IS NULL)
      )
    )
  );
