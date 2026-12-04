import { describe, expect, it, vi } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import type { Prisma } from "@prisma/client";
import type { PrismaService } from "@corely/data";
import { PrismaCrmReportQueryAdapter } from "../infrastructure/prisma/prisma-crm-report-query.adapter";
describe("CRM report numeric boundaries", () => {
  it("returns an explicit unavailable total instead of rounding an unsafe sum", async () => {
    const client = mockDeep<Prisma.TransactionClient>();
    client.$queryRaw
      .mockResolvedValueOnce([
        {
          currency: "EUR",
          kind: "created",
          count: 5000000n,
          value: 9007199254740993n,
          missing: 0n,
        },
      ])
      .mockResolvedValueOnce([]);
    client.deal.groupBy.mockResolvedValue([]);
    client.activity.count.mockResolvedValue(0);
    const prisma = {
      $transaction: vi.fn(async (work: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        work(client)
      ),
    } as unknown as PrismaService;
    const result = await new PrismaCrmReportQueryAdapter(prisma).report(
      "tenant",
      { pipelineId: "default", from: "2026-11-01T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" },
      new Date("2026-12-04T00:00:00Z")
    );
    expect(result.currencies[0].created).toEqual({
      count: 5000000,
      valueCents: null,
      missingAmounts: 0,
      overflow: true,
    });
    expect(result.totals.created).toBe(5000000);
  });
});
