import { Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import { moneyAmountFromStorage } from "@corely/contracts";
import { EntryStatus, Prisma } from "@prisma/client";
import type {
  AccountingReportQueryPort,
  AccountActivityQuery,
  AccountActivityTotals,
  LedgerLineRow,
} from "../../application/ports/accounting-report-query.port";

@Injectable()
export class PrismaAccountingReportQueryAdapter implements AccountingReportQueryPort {
  constructor(private readonly prisma: PrismaService) {}

  async getAccountActivityTotals(query: AccountActivityQuery): Promise<AccountActivityTotals> {
    const from = query.fromDate
      ? Prisma.sql`AND entry."postingDate" >= ${query.fromDate}::date`
      : Prisma.empty;
    const to = query.toDate
      ? Prisma.sql`AND entry."postingDate" <= ${query.toDate}::date`
      : Prisma.empty;
    const before = query.toDateExclusive
      ? Prisma.sql`AND entry."postingDate" < ${query.toDateExclusive}::date`
      : Prisma.empty;

    // Keep gross activity exact until the report knows which values it has to expose.
    const [totals] = await this.prisma.$queryRaw<{ debits: string; credits: string }[]>`
      SELECT
        COALESCE(SUM(COALESCE(line."amountMinor", line."amountCents"))
          FILTER (WHERE line.direction = 'Debit'), 0)::text AS debits,
        COALESCE(SUM(COALESCE(line."amountMinor", line."amountCents"))
          FILTER (WHERE line.direction = 'Credit'), 0)::text AS credits
      FROM accounting."JournalLine" line
      JOIN accounting."JournalEntry" entry ON entry.id = line."journalEntryId"
        AND entry."tenantId" = line."tenantId"
      WHERE line."tenantId" = ${query.tenantId}
        AND line."ledgerAccountId" = ${query.accountId}
        AND entry.status IN ('Posted', 'Reversed')
        ${from} ${to} ${before}
    `;

    return {
      debitsCents: BigInt(totals.debits),
      creditsCents: BigInt(totals.credits),
    };
  }

  async listLedgerLines(query: {
    tenantId: string;
    accountId: string;
    fromDate: string;
    toDate: string;
  }): Promise<LedgerLineRow[]> {
    const lines = await this.prisma.journalLine.findMany({
      where: {
        tenantId: query.tenantId,
        ledgerAccountId: query.accountId,
        journalEntry: {
          is: {
            status: { in: [EntryStatus.Posted, EntryStatus.Reversed] },
            postingDate: {
              gte: new Date(query.fromDate),
              lte: new Date(query.toDate),
            },
          },
        },
      },
      include: {
        journalEntry: true,
      },
      orderBy: [{ journalEntry: { postingDate: "asc" } }, { journalEntryId: "asc" }, { id: "asc" }],
    });

    return lines.map(({ amountMinor, ...line }) => ({
      ...line,
      amountCents: moneyAmountFromStorage(amountMinor ?? line.amountCents),
    }));
  }
}
