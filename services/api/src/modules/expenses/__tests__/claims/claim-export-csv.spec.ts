import type { ExpenseClaimExport } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { decimalAmount, renderClaimExportCsv } from "../../domain/claims/claim-export-csv";

const batch: ExpenseClaimExport = {
  id: "00000000-0000-4000-8000-000000000001",
  number: 3,
  schemaVersion: 1,
  createdAt: "2026-12-10T09:00:00.000Z",
  createdByName: "Bea Example",
  lineCount: 1,
  claimCount: 1,
  totals: [{ currency: "EUR", claimsCents: -8950, reimbursementsCents: 0 }],
  lines: [
    {
      id: "00000000-0000-4000-8000-000000000002",
      number: 1,
      type: "CLAIM_REVERSAL",
      claimId: "00000000-0000-4000-8000-000000000003",
      submissionNumber: 1,
      employeeName: "Anna Example",
      amountCents: -8950,
      currency: "EUR",
      merchant: '=HYPERLINK("http://example.invalid")',
      expenseDate: "2026-12-08",
      category: "travel",
      purpose: "Line one\nline two, with comma",
      allocationLabels: [{ type: "Cost centre", values: ["Sales", "Support"] }],
      receipts: [],
      missingReceiptReason: "Lost",
      approvedAt: "2026-12-09T09:00:00.000Z",
      approvedByName: "Rita Example",
      reimbursementId: null,
      paidOn: null,
      reference: null,
      reversesLineId: "00000000-0000-4000-8000-000000000004",
      reversesBatchNumber: 2,
    },
  ],
};

describe("claim export CSV", () => {
  it("writes signed decimal amounts for the digits of each currency", () => {
    expect(decimalAmount(-8950, "EUR")).toBe("-89.50");
    expect(decimalAmount(5, "EUR")).toBe("0.05");
    expect(decimalAmount(250000, "VND")).toBe("250000");
    expect(decimalAmount(-1234, "KWD")).toBe("-1.234");
  });

  it("is stable, keeps amounts numeric and neutralises formulas in text", () => {
    const csv = renderClaimExportCsv(batch);
    expect(renderClaimExportCsv(structuredClone(batch))).toBe(csv);
    const [header, row] = csv.replace("﻿", "").split("\r\n");
    expect(header.split(",")).toHaveLength(26);
    expect(row).toContain(",-89.50,");
    expect(row).toContain(`"'=HYPERLINK(""http://example.invalid"")"`);
    expect(row).toContain('"Line one\nline two, with comma"');
    expect(row).toContain('"Cost centre: Sales, Support"');
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});
