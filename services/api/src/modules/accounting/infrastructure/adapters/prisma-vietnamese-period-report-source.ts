import { moneyAmountFromStorage } from "@corely/contracts";
import { getPrismaClient, PrismaService } from "@corely/data";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { approvedOpeningBalanceEntryId } from "../../domain/opening-balances";
import type { PeriodReportLine } from "../../domain/vietnamese-period-report";
import type { VietnamesePeriodReportSourcePort } from "../../application/ports/vietnamese-period-report-source.port";

const MAX_CLOSE_REPORT_LINES = 4_000;

@Injectable()
export class PrismaVietnamesePeriodReportSource implements VietnamesePeriodReportSourcePort {
  constructor(private readonly prisma: PrismaService) {}

  async readLines(
    tenantId: string,
    legalEntityId: string,
    throughDate: string,
    tx?: TransactionContext
  ): Promise<PeriodReportLine[]> {
    const records = await getPrismaClient(this.prisma, tx).journalLine.findMany({
      where: {
        tenantId,
        journalEntry: {
          tenantId,
          status: { in: ["Posted", "Reversed"] },
          postingDate: { lte: new Date(`${throughDate}T00:00:00Z`) },
        },
      },
      include: { journalEntry: true, ledgerAccount: true },
      take: MAX_CLOSE_REPORT_LINES + 1,
      orderBy: { id: "asc" },
    });
    if (records.length > MAX_CLOSE_REPORT_LINES) {
      throw new ValidationError("This report exceeds the pilot's maximum supported ledger size.");
    }

    return records.map((line) => {
      const { journalEntry: entry, ledgerAccount: account } = line;
      if (account.tenantId !== tenantId || line.currency !== "VND" || !entry.entryNumber) {
        throw new ValidationError(
          "Review journal currency, numbering and ledger scope before reporting."
        );
      }
      const date = entry.postingDate.toISOString().slice(0, 10);
      return {
        entryId: entry.id,
        approvedOpening:
          entry.sourceType === "Migration" &&
          entry.entryNumber === entry.id &&
          entry.id ===
            approvedOpeningBalanceEntryId(tenantId, legalEntityId, Number(date.slice(0, 4))),
        reversesEntryId: entry.reversesEntryId,
        reversedByEntryId: entry.reversedByEntryId,
        lineId: line.id,
        entryNumber: entry.entryNumber,
        date,
        memo: line.lineMemo ?? entry.memo,
        accountCode: account.code,
        accountName: account.name,
        direction: line.direction,
        amount: moneyAmountFromStorage(line.amountMinor ?? line.amountCents).toString(),
        sourceType: entry.sourceType,
        sourceId: entry.sourceId,
        sourceReference: line.reference ?? entry.sourceRef,
        partyId: findParty(line.tags, account.code),
      };
    });
  }
}

function findParty(tags: string | null, account: string): string | null {
  const role = account === "131" ? "customer" : account === "331" ? "supplier" : null;
  if (!tags || !role) {
    return null;
  }
  const values: unknown = JSON.parse(tags);
  if (!Array.isArray(values)) {
    return null;
  }
  for (const tag of values) {
    if (typeof tag !== "string") {
      continue;
    }
    const [key, id] = tag.split(":");
    if ((key === role || key === `opening-${role}`) && id) {
      return id;
    }
  }
  return null;
}
