import { describe, expect, it } from "vitest";
import { readOpeningBalanceRows } from "./opening-balance-rows";

const accounts = [
  { id: "cash", code: "111" },
  { id: "payable", code: "331" },
];

describe("opening balance spreadsheet rows", () => {
  it("maps account codes and preserves exact whole đồng and outstanding references", () => {
    expect(
      readOpeningBalanceRows(
        "111\tNợ\t2500000001\r\n331\tCredit\t2500000001\tsupplier\tparty-1\tBILL-1\t2026-02-01",
        accounts
      )
    ).toEqual({
      lines: [
        { accountId: "cash", direction: "Debit", amountMinor: 2_500_000_001 },
        {
          accountId: "payable",
          direction: "Credit",
          amountMinor: 2_500_000_001,
          outstandingItem: {
            kind: "supplier",
            partyId: "party-1",
            documentRef: "BILL-1",
            dueDate: "2026-02-01",
          },
        },
      ],
    });
  });

  it.each([
    "111\tNợ\t12345.5",
    "111\tNợ\t9007199254740992",
    "601\tNợ\t12345",
    "331\tCó\t12345\tsupplier",
  ])("identifies an invalid row without rounding or dropping it", (row) => {
    expect(readOpeningBalanceRows(`\n${row}`, accounts)).toEqual({ invalidRow: 2 });
  });

  it("reads euro amounts with up to two decimals as cents", () => {
    expect(
      readOpeningBalanceRows("111\tSoll\t25000,5\n331\tHaben\t25000.50", accounts, "EUR")
    ).toEqual({
      lines: [
        { accountId: "cash", direction: "Debit", amountMinor: 2_500_050 },
        { accountId: "payable", direction: "Credit", amountMinor: 2_500_050 },
      ],
    });
  });

  it.each(["111\tSoll\t1.234,56", "111\tSoll\t12.345", "111\tSoll\t0", "111\tSoll\t-5"])(
    "rejects ambiguous or non-positive euro amounts",
    (row) => {
      expect(readOpeningBalanceRows(row, accounts, "EUR")).toEqual({ invalidRow: 1 });
    }
  );
});
