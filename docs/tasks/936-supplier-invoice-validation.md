# 936 Supplier invoice validation

## Tracking and outcome

- [Issue #936](https://github.com/Corely-AI/corely/issues/936), part of [finance epic #944](https://github.com/Corely-AI/corely/issues/944).
- Branch `936-supplier-invoice-validation` targets `development`. The current base includes [recurring purchase orders #950](https://github.com/Corely-AI/corely/issues/950).
- Suppliers see actionable errors beside the affected inputs. Submission focuses the first marked field. Suppliers can submit VND invoices above 20 million VND and can leave the original attachment blank.

## Implementation

The public Backoffice route uses validation paths from the Purchasing contracts and the API's Problem Details responses. The server validates the full invoice amount using the linked purchase order's currency. Supplier payloads retain the existing scale of 100. The vendor bill repository uses the existing whole-dong and expanded-column storage paths.

For composed requests, the database accepts a completed submission with its fingerprint even when no original is attached. Original files that are supplied go through the existing content checks. See [supplier invoice requests](../backend/supplier-invoice-requests.md) for deployment order and the wide-money rollout prerequisite.
