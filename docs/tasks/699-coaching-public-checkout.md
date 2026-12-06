# 699. Book and pay for a coaching service in Backoffice

[Issue #699](https://github.com/Corely-AI/corely/issues/699) builds on the service policy in #698. Public checkout uses Booking's hold and resource conflict checks, verified email and workspace-scoped Party binding, and the coaching Stripe adapter. The checkout callback reads the stored provider result.

The public route is disabled by default. Keep it disabled until the Sign invitation, verified confirmation, and refund paths from #700 and #701 are integrated and verified together. A local test setup should use captured test email and Stripe fixtures.
