# 665 Vietnamese ledger setup and opening balances

## Tracking and outcome

[Issue #665](https://github.com/Corely-AI/corely/issues/665) follows [VND support #664](https://github.com/Corely-AI/corely/issues/664) under [the Vietnamese accounting pilot #663](https://github.com/Corely-AI/corely/issues/663). Implemented work belongs to `665-vietnamese-ledger-setup`. The intended merge target is `development` after #664 integrates.

Set up one VND ledger for the Vietnamese legal entity linked to the active workspace. Record the selected accounting profile, who confirmed it and when, then seed its chart and periods in one transaction. Preview a balanced opening import and approve it with a restricted action that writes one posted opening journal and one audit event.

## Pilot assumptions

Use a synthetic November 2026 close under Circular 133 for an eligible service SME already applying that regime. Use this fixture to exercise the chart, customer and supplier opening items and month-end comparison. Confirm the accountant's actual fiscal year and regime before activation. The Ministry of Finance has consulted on a revised SME regime. [Circular 133 and appendices](https://congbao.chinhphu.vn/van-ban/thong-tu-so-133-2016-tt-btc-21048.htm) · [SME regime consultation](https://www.mof.gov.vn/bo-tai-chinh/dong-gop-y-kien-du-thao-van-ban/bang-tong-hop-giai-trinh-y-kien-tham-gia-doi-voi-du-thao-thong-tu-huong-dan-che-do-ke-toan-doanh-nghiep-nho-va-vua)

MISA meInvoice is the first provider to evaluate for #668. Its documentation describes a test environment, reference-key deduplication and electronic document retrieval. Proceed with a company's contracted provider if that provider meets the sandbox acceptance checks. [MISA test and integration guide](https://doc.meinvoice.vn/itg/intro.html) · [MISA API reference](https://developer.misa.vn/products-openapi/MEINVOICE?item=019f92e2-dbf0-75de-8484-8cba3ece8ee7)

## Reuse and design

- Authority comes from authenticated identity, the authorized workspace and its stored legal-entity relation. Pilot installation and role authorization are separate requirements. Accounting continues to own the tenant ledger.
- Existing workspace-keyed ledgers keep their separate history and remain accessible through an authorized workspace. Pilot activation requires a fresh workspace for its ledger. During rollout, verify required Accounting grants for custom finance roles and retain explicit denials.
- Opening approval validates the selected period, active account, customer or supplier role, exact balanced totals and review fingerprint. Approved entries retain the source and party/document references as a migration journal, so they can be reconciled without creating duplicate invoices or bills.
- The source-document references and effective chart/report versions are used by later sales, purchasing and reporting tickets.

## Verification

- The targeted Accounting and Identity access suites passed 27 tests. They cover authenticated scope, optional installation, a different legal entity in the same tenant, and separate opening approval permissions.
- PostgreSQL 16 setup and approval checks passed in a disposable database. They cover concurrent setup and opening approval, scope rejection, rollback on audit failure, exact minor-unit totals, audit provenance and legacy EUR setup preservation.
- The additive role grant migration preserved existing grants and explicit denials in a separate disposable PostgreSQL 16 database. Replaying it added no rows.

## UI review

The Backoffice fixture used synthetic responses. On a 1440 × 980 desktop in Vietnamese, an authorized user confirmed the TT133 profile, saw the chart, corrected an unbalanced opening submission and approved a preview containing 2,500,000,001 VND. Changing a line invalidated the prior review fingerprint. On a 390 × 844 phone viewport, setup was denied for a role without permission. [Setup](665-assets/tt133-setup-desktop.png) · [Chart](665-assets/tt133-chart-desktop.png) · [Opening review](665-assets/tt133-opening-preview-desktop.png) · [Denied setup](665-assets/tt133-setup-denied-mobile.png)

A simulated service outage on the opening page displayed a retry button and restored the form after retry. The phone permission-denied case continued to show the access message. [Opening page retry](665-assets/tt133-opening-retry-desktop.png)
