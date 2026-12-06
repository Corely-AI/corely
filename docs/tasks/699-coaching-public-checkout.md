# 699. Book and pay for a coaching service in Backoffice

[Issue #699](https://github.com/Corely-AI/corely/issues/699) builds on the service policy in #698. Public checkout uses Booking's hold and resource conflict checks, verified email and workspace-scoped Party binding, and the coaching Stripe adapter. The checkout callback reads the stored provider result.

The public route is disabled by default. Keep it disabled until the Sign invitation, verified confirmation, and refund paths from #700 and #701 are integrated and verified together. A local test setup should use captured test email and Stripe fixtures.

## Browser verification

Chromium rendered the public Backoffice route with synthetic API responses. The walkthrough selected an available slot, opened a simulated verified-email link, continued through a mocked Stripe redirect and showed the payment-received receipt. The screenshots use synthetic data.

- [Slot and email verification at 1200 px](699-assets/verify-email.png)
- [Receipt awaiting signature at 390 px](699-assets/awaiting-signature.png)

The six focused webhook checks cover mismatched session, price, currency, merchant and engagement, and redelivery if the event arrives before the checkout session is stored. The browser check used Stripe and email fixtures.

The PostgreSQL contention check ran against a migrated disposable database. Two connections competed for the same slot and only one hold was created. The test also verified workspace isolation and a replacement reservation after cancellation.
