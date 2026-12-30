import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { ListFinanceInboxInputSchema, type FinanceInboxSource } from "@corely/contracts";
import { parseLocalDate } from "@corely/kernel";
import { describe, expect, it, vi } from "vitest";
import type {
  FinanceInboxCandidate,
  FinanceInboxSourcePage,
} from "../../../shared/finance-inbox/finance-inbox-source";
import { ListFinanceInbox } from "./list-finance-inbox";

const workspace = { tenantId: "tenant-a", workspaceId: "workspace-a", userId: "member-a" };
const date = new Date("2026-03-20T14:00:00.000Z");

function row(source: FinanceInboxSource, id: string, counterparty: string): FinanceInboxCandidate {
  return {
    position: { id, createdAt: date.toISOString() },
    item: {
      source,
      id,
      label: null,
      counterparty,
      date: "2026-03-20",
      amountMinor: 1200,
      currency: source === "VENDOR_BILL" ? "JPY" : "USD",
      amountScale: source === "VENDOR_BILL" ? 0 : 2,
      nextAction: source === "VENDOR_BILL" ? "RECORD_PAYMENT" : "REVIEW",
      responsibleRole: source === "VENDOR_BILL" ? "FINANCE" : "REVIEWER",
      overdue: source === "VENDOR_BILL" || null,
      reviewStatus: "PENDING",
      paymentStatus: null,
      filingStatus: null,
    },
  };
}

function read(page: FinanceInboxSourcePage, rows: FinanceInboxCandidate[]) {
  const offset = page.after
    ? rows.findIndex(({ position }) => position.id === page.after?.id) + 1
    : 0;
  return rows.slice(offset, offset + page.take);
}

function fixture(
  options: {
    canReview?: boolean;
    expenseRead?: boolean;
    failBills?: boolean;
    bills?: FinanceInboxCandidate[];
  } = {}
) {
  const bills = vi.fn(
    async (
      _tenantId: string,
      _workspaceId: string,
      _today: string,
      page: FinanceInboxSourcePage
    ) => {
      if (options.failBills) {
        throw new Error("synthetic read outage");
      }
      return read(
        page,
        options.bills ?? [
          row("VENDOR_BILL", "bill-1", "Tamarind Works"),
          row("VENDOR_BILL", "bill-2", "Fern Supply"),
        ]
      );
    }
  );
  const receipts = vi.fn(async (actor: { canReview: boolean }, page: FinanceInboxSourcePage) =>
    read(page, actor.canReview ? [row("RECEIPT_DRAFT", "unassigned", "Unassigned Coffee")] : [])
  );
  const expenses = vi.fn(async (_workspaceId: string, page: FinanceInboxSourcePage) =>
    read(page, [row("EXPENSE", "expense-1", "Paper Shop")])
  );
  const claims = vi.fn(async () => null);
  const service = new ListFinanceInbox(
    {
      execute: async ({ workspaceId }) => ({
        permissions: {
          allowAll: false,
          denied: [],
          allowed:
            options.expenseRead === false
              ? ["purchasing.read"]
              : workspaceId === "workspace-a"
                ? ["expenses.read", "purchasing.read"]
                : ["expenses.read"],
        },
      }),
    },
    {
      execute: async ({ userId }) => {
        if (userId === "stranger") {
          throw new ForbiddenException();
        }
        return { name: "Synthetic workspace", canManage: options.canReview };
      },
    },
    {
      resolve: async ({ workspaceId }) => ({
        entitlement: {
          isAppEnabled: (app) =>
            app === "expenses" || (app === "purchasing" && workspaceId === "workspace-a"),
        },
        capabilities: { "purchasing.purchaseOrders": true },
      }),
    },
    { nowUtc: () => date, instantToTenantLocalDate: async () => parseLocalDate("2026-03-20") },
    { listFinanceInboxBills: bills },
    { listFinanceInboxExpenses: expenses },
    { listFinanceInboxReceipts: receipts },
    { openFinanceInboxClaims: claims }
  );
  return { service, bills, expenses, receipts, claims };
}

describe("ListFinanceInbox", () => {
  it("composes only authorized sources and passes reviewer authority to receipts", async () => {
    const buyer = fixture({ expenseRead: false });
    const data = await buyer.service.execute(ListFinanceInboxInputSchema.parse({}), workspace);
    expect(data.items.map(({ source }) => source)).toEqual(["VENDOR_BILL", "VENDOR_BILL"]);
    expect(data.sources.EXPENSE).toBe("UNAVAILABLE");
    expect(buyer.expenses).not.toHaveBeenCalled();
    expect(buyer.receipts).not.toHaveBeenCalled();

    const reviewer = fixture({ canReview: true });
    const expenseOnly = await reviewer.service.execute(ListFinanceInboxInputSchema.parse({}), {
      ...workspace,
      workspaceId: "workspace-b",
    });
    expect(expenseOnly.sources.VENDOR_BILL).toBe("UNAVAILABLE");
    expect(expenseOnly.items.map(({ id }) => id)).toEqual(["unassigned", "expense-1"]);
    expect(reviewer.bills).not.toHaveBeenCalled();
    expect(reviewer.receipts).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "workspace-b", canReview: true }),
      expect.any(Object)
    );
  });

  it("replays tied pages without duplicates and rejects actor, workspace and filter changes", async () => {
    const { service } = fixture({ canReview: true });
    const query = ListFinanceInboxInputSchema.parse({ pageSize: 2 });
    const first = await service.execute(query, workspace);
    expect(first.items.map(({ id }) => id)).toEqual(["bill-1", "bill-2"]);
    const next = { ...query, cursor: first.nextCursor ?? undefined };
    expect(first.nextCursor).toBeTruthy();
    const second = await service.execute(next, workspace);
    expect(second.items.map(({ id }) => id)).toEqual(["unassigned", "expense-1"]);
    expect(second.nextCursor).toBeNull();
    expect(await service.execute(next, workspace)).toEqual(second);
    for (const context of [
      { ...workspace, userId: "other-member" },
      { ...workspace, workspaceId: "workspace-b" },
    ]) {
      await expect(service.execute(next, context)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(service.execute({ ...next, q: "fern" }, workspace)).rejects.toBeInstanceOf(
      BadRequestException
    );
    await expect(
      service.execute(query, { ...workspace, userId: "stranger" })
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("matches source, action, record date and search while preserving money scales", async () => {
    const { service, expenses } = fixture();
    const filtered = await service.execute(
      ListFinanceInboxInputSchema.parse({
        source: "VENDOR_BILL",
        action: "RECORD_PAYMENT",
        fromDate: "2026-03-19",
        toDate: "2026-03-20",
        q: "FERN",
      }),
      workspace
    );
    expect(filtered.items).toMatchObject([
      { id: "bill-2", currency: "JPY", amountMinor: 1200, amountScale: 0 },
    ]);
    expect(filtered.sources.EXPENSE).toBe("AVAILABLE");
    expect(expenses).not.toHaveBeenCalled();
    const outside = await service.execute(
      ListFinanceInboxInputSchema.parse({ fromDate: "2026-03-21" }),
      workspace
    );
    expect(outside.items).toEqual([]);
  });

  it("continues after a bounded scan without dropping sparse matches", async () => {
    const bills = Array.from({ length: 110 }, (_, index) =>
      row("VENDOR_BILL", `bill-${index}`, index === 105 ? "Rare supplier" : "Fern Supply")
    );
    const { service, bills: readBills } = fixture({ bills });
    const query = ListFinanceInboxInputSchema.parse({ source: "VENDOR_BILL", q: "rare" });
    const first = await service.execute(query, workspace);
    expect(first.items).toEqual([]);
    expect(first.nextCursor).toBeTruthy();
    expect(readBills).toHaveBeenCalledTimes(4);
    const next = await service.execute(
      { ...query, cursor: first.nextCursor ?? undefined },
      workspace
    );
    expect(next.items.map(({ id }) => id)).toEqual(["bill-105"]);
    expect(next.nextCursor).toBeNull();
  });

  it("keeps a failed source separate from an authorized empty source", async () => {
    const { service } = fixture({ failBills: true });
    const data = await service.execute(
      ListFinanceInboxInputSchema.parse({ pageSize: 1 }),
      workspace
    );
    expect(data.sources).toMatchObject({
      VENDOR_BILL: "FAILED",
      RECEIPT_DRAFT: "AVAILABLE",
      CLAIM: "UNAVAILABLE",
    });
    expect(data.items.map(({ id }) => id)).toEqual(["expense-1"]);
    expect(data.nextCursor).toBeNull();
  });
});
