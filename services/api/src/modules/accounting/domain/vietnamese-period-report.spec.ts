import {
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  type VietnamesePeriodReport,
} from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { buildVietnamesePeriodReport, type PeriodReportLine } from "./vietnamese-period-report";

type Line = VietnamesePeriodReport["journal"][number];
const accountNames: Record<string, string> = {
  "1121": "Ngân hàng",
  "131": "Khách hàng",
  "1331": "Thuế GTGT đầu vào",
  "331": "Nhà cung cấp",
  "33311": "Thuế GTGT đầu ra",
  "4111": "Vốn góp",
  "5113": "Doanh thu",
  "6422": "Chi phí",
};

function entry(
  id: string,
  date: string,
  sourceType: Line["sourceType"],
  legs: Array<[code: string, direction: Line["direction"], amount: string, party?: string]>,
  references?: Pick<PeriodReportLine, "approvedOpening" | "reversesEntryId" | "reversedByEntryId">
): PeriodReportLine[] {
  return legs.map(([accountCode, direction, amount, partyId], index) => ({
    entryId: id,
    entryNumber: id,
    lineId: `${id}-${index}`,
    date,
    memo: id,
    accountCode,
    accountName: accountNames[accountCode] ?? accountCode,
    direction,
    amount,
    sourceType,
    sourceId: id,
    sourceReference: `source-${id}`,
    partyId: partyId ?? null,
    ...references,
  }));
}

const profile = {
  legalEntityId: "pilot-company",
  fiscalYear: 2026,
  profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  regime: "TT133",
  jurisdiction: "VN",
  confirmedBy: "accountant",
  confirmedAt: "2026-11-01T00:00:00.000Z",
} as const;
const period = {
  id: "november",
  name: "November 2026",
  fromDate: "2026-11-01",
  toDate: "2026-11-30",
  closedAt: "2026-12-01T01:00:00.000Z",
};

describe("Vietnamese period reports", () => {
  it("reconciles opening balances, trial balance, settlements and a later correction exactly", () => {
    const opening = entry(
      "JE01",
      "2026-01-01",
      "Migration",
      [
        ["1121", "Debit", "2500000001"],
        ["4111", "Credit", "2500000001"],
      ],
      { approvedOpening: true }
    );
    const sale = entry("JE02", "2026-11-10", "Invoice", [
      ["131", "Debit", "10800000", "customer"],
      ["5113", "Credit", "10000000"],
      ["33311", "Credit", "800000"],
    ]);
    const receipt = entry("JE03", "2026-11-12", "Payment", [
      ["1121", "Debit", "4800000"],
      ["131", "Credit", "4800000", "customer"],
    ]);
    const purchase = entry("JE04", "2026-11-14", "VendorBill", [
      ["1331", "Debit", "300000"],
      ["6422", "Debit", "3700000"],
      ["331", "Credit", "4000000", "supplier"],
    ]);
    const payment = entry("JE05", "2026-11-20", "BillPayment", [
      ["331", "Debit", "1000000", "supplier"],
      ["1121", "Credit", "1000000"],
    ]);
    const correction = entry("JE06", "2026-12-02", "Adjustment", [
      ["5113", "Debit", "10000000"],
      ["33311", "Debit", "800000"],
      ["131", "Credit", "10800000", "customer"],
    ]);
    const report = buildVietnamesePeriodReport({
      lines: [...opening, ...sale, ...receipt, ...purchase, ...payment, ...correction],
      profile,
      period,
    });

    expect(report.journal.some(({ entryId }) => entryId === "JE06")).toBe(false);
    expect(report.journal.find(({ entryId }) => entryId === "JE04")?.sourceReference).toBe(
      "source-JE04"
    );
    expect(report.trialBalance).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accountCode: "1121",
          openingDebit: "2500000001",
          closingDebit: "2503800001",
        }),
        expect.objectContaining({ accountCode: "1331", closingDebit: "300000" }),
        expect.objectContaining({ accountCode: "33311", closingCredit: "800000" }),
      ])
    );
    const total = (column: "closingDebit" | "closingCredit") =>
      report.trialBalance.reduce((sum, item) => sum + BigInt(item[column]), 0n);
    expect(total("closingDebit")).toBe(total("closingCredit"));
    expect(report.counterparties).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "CUSTOMER", partyId: "customer", closingDebit: "6000000" }),
        expect.objectContaining({
          role: "SUPPLIER",
          partyId: "supplier",
          closingCredit: "3000000",
        }),
      ])
    );
    const position = report.statements["B01a-DNN"];
    expect(position.find(({ code }) => code === "200")?.current).toBe("2510100001");
    expect(position.find(({ code }) => code === "500")?.current).toBe("2510100001");
    expect(report.statements["B02-DNN"].find(({ code }) => code === "60")).toMatchObject({
      current: "6300000",
      comparative: null,
    });
    expect(report.reviewIssues).toEqual([{ kind: "COMPARATIVE_MISSING", reference: "2025" }]);
  });

  it("flags activity from unfamiliar accounts and lines missing counterparty attribution", () => {
    const report = buildVietnamesePeriodReport({
      lines: entry("JE01", "2026-11-01", "Manual", [
        ["131", "Debit", "1"],
        ["999", "Credit", "1"],
      ]),
      profile,
      period,
    });
    expect(report.reviewIssues).toEqual(
      expect.arrayContaining([
        { kind: "UNMAPPED_ACCOUNT", reference: "999" },
        { kind: "MISSING_PARTY", reference: "JE01" },
      ])
    );
  });

  it("keeps mid-period opening imports out of turnover and orders them before same-day activity", () => {
    const report = buildVietnamesePeriodReport({
      lines: [
        ...entry("earlier", "2026-11-02", "Invoice", [
          ["1121", "Debit", "5"],
          ["5113", "Credit", "5"],
        ]),
        ...entry("JE01", "2026-11-15", "Migration", [
          ["1121", "Debit", "10"],
          ["5113", "Credit", "10"],
        ]),
        ...entry(
          "opening-review",
          "2026-11-15",
          "Migration",
          [
            ["1121", "Debit", "100"],
            ["4111", "Credit", "100"],
          ],
          { approvedOpening: true }
        ),
      ],
      profile,
      period,
    });
    expect(report.generalLedger.filter(({ accountCode }) => accountCode === "1121")).toMatchObject([
      { entryId: "earlier", runningBalance: "105" },
      { entryId: "opening-review", runningBalance: "105" },
      { entryId: "JE01", runningBalance: "115" },
    ]);
    expect(report.trialBalance.find(({ accountCode }) => accountCode === "1121")).toMatchObject({
      openingDebit: "100",
      periodDebit: "15",
      closingDebit: "115",
    });
    expect(report.statements["B02-DNN"].find(({ code }) => code === "01")?.current).toBe("15");
    expect(report.statements["B01a-DNN"].every(({ comparative }) => comparative === null)).toBe(
      true
    );
  });

  it("uses the same income measure for prior-year periods and excludes their opening imports", () => {
    const report = buildVietnamesePeriodReport({
      lines: [
        ...entry(
          "opening-prior",
          "2025-01-01",
          "Migration",
          [
            ["1121", "Debit", "100"],
            ["5113", "Credit", "100"],
          ],
          { approvedOpening: true }
        ),
        ...entry("JE01", "2025-11-15", "Invoice", [
          ["1121", "Debit", "5"],
          ["5113", "Credit", "5"],
        ]),
      ],
      profile,
      period,
    });
    expect(report.statements["B02-DNN"].find(({ code }) => code === "01")).toMatchObject({
      current: "0",
      comparative: "5",
    });
    expect(report.statements["B01a-DNN"].find(({ code }) => code === "110")?.comparative).toBe(
      "105"
    );
  });

  it("reports missing comparative values when prior-year activity is outside the cutoff", () => {
    const report = buildVietnamesePeriodReport({
      lines: entry("later", "2025-12-15", "Migration", [
        ["1121", "Debit", "5"],
        ["5113", "Credit", "5"],
      ]),
      profile,
      period,
    });
    expect(report.statements["B02-DNN"].every(({ comparative }) => comparative === null)).toBe(
      true
    );
    expect(report.statements["B01a-DNN"].find(({ code }) => code === "110")?.comparative).toBe("5");
    expect(report.reviewIssues).toContainEqual({ kind: "COMPARATIVE_MISSING", reference: "2025" });
  });

  it("clears an unmapped account only for a complete linked reversal", () => {
    const original = entry(
      "original",
      "2026-11-05",
      "Manual",
      [
        ["999", "Debit", "7"],
        ["1121", "Credit", "7"],
      ],
      { reversedByEntryId: "reversal" }
    );
    const reversal = entry(
      "reversal",
      "2026-11-06",
      "Adjustment",
      [
        ["999", "Credit", "7"],
        ["1121", "Debit", "7"],
      ],
      { reversesEntryId: "original" }
    );
    const offset = entry("offset", "2026-11-06", "Manual", [
      ["999", "Credit", "7"],
      ["1121", "Debit", "7"],
    ]);
    const unmapped = { kind: "UNMAPPED_ACCOUNT", reference: "999" };
    expect(
      buildVietnamesePeriodReport({ profile, period, lines: [...original, ...reversal] })
        .reviewIssues
    ).not.toContainEqual(unmapped);
    expect(
      buildVietnamesePeriodReport({ profile, period, lines: [...original, ...offset] }).reviewIssues
    ).toContainEqual(unmapped);
  });

  it.each([
    {
      slice: "the beginning-of-year position",
      originalDate: "2026-01-01",
      reversalDate: "2026-11-06",
      approvedOpening: true,
    },
    {
      slice: "the current-year income statement",
      originalDate: "2026-11-05",
      reversalDate: "2026-11-06",
      approvedOpening: true,
    },
    {
      slice: "the prior-year income cutoff",
      originalDate: "2025-11-06",
      reversalDate: "2025-12-06",
      approvedOpening: false,
    },
  ])(
    "keeps unmapped activity when a linked reversal crosses $slice",
    ({ originalDate, reversalDate, approvedOpening }) => {
      const report = buildVietnamesePeriodReport({
        profile,
        period,
        lines: [
          ...entry(
            "original",
            originalDate,
            approvedOpening ? "Migration" : "Manual",
            [
              ["1121", "Debit", "100"],
              ["999", "Credit", "100"],
            ],
            { approvedOpening, reversedByEntryId: "reversal" }
          ),
          ...entry(
            "reversal",
            reversalDate,
            "Adjustment",
            [
              ["1121", "Credit", "100"],
              ["999", "Debit", "100"],
            ],
            { reversesEntryId: "original" }
          ),
        ],
      });
      expect(report.trialBalance.find(({ accountCode }) => accountCode === "999")).toMatchObject({
        closingDebit: "0",
        closingCredit: "0",
      });
      expect(report.reviewIssues).toContainEqual({ kind: "UNMAPPED_ACCOUNT", reference: "999" });
    }
  );
});
