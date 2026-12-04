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
});
