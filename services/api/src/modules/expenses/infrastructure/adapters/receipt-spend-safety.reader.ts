import { ExpenseReceiptDraftSchema, type ExpenseReceiptDraft } from "@corely/contracts";
import { getPrismaClient, PrismaService } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { SpendOriginalFingerprints } from "../../../documents/spend-originals.public";
import {
  spendAmountAtScale,
  type SpendFacts,
  type SpendScope,
  type SpendSourceReader,
} from "../../../../shared/spend-safety/facts";
import { nearbyDates } from "../../../../shared/spend-safety/merchant-match";
import { PrismaExpenseReceiptDraftStore } from "./prisma-expense-receipt-draft-store";

// Receipt intake and Expense persistence both store hundredths of the major currency unit.
const receiptAmountScale = 2;

@Injectable()
export class ReceiptSpendSafetyReader implements SpendSourceReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: PrismaExpenseReceiptDraftStore,
    private readonly documents: SpendOriginalFingerprints
  ) {}

  async find(scope: SpendScope, id: string, tx?: TransactionContext) {
    const draft = await this.drafts.find(scope, id, tx);
    if (!draft) {
      return null;
    }
    const hashes = await this.documents.find(scope, "RECEIPT", { ids: [id] }, tx);
    return this.facts(draft, hashes.get(id));
  }

  async forSubmission(scope: SpendScope, draft: ExpenseReceiptDraft, tx: TransactionContext) {
    const hashes = await this.documents.find(scope, "RECEIPT", { ids: [draft.id] }, tx);
    return this.facts(draft, hashes.get(draft.id));
  }

  async candidates(scope: SpendScope, subject: SpendFacts, tx?: TransactionContext) {
    const matching = subject.hashes.length
      ? await this.documents.find(scope, "RECEIPT", { hashes: subject.hashes }, tx)
      : new Map<string, string>();
    const predicates: Prisma.ExtKvWhereInput[] = [];
    if (matching.size) {
      predicates.push({ key: { in: [...matching.keys()] } });
    }
    const amountCents = spendAmountAtScale(subject, receiptAmountScale);
    if (subject.date && subject.currency && amountCents !== null) {
      predicates.push({
        AND: [
          { value: { path: ["currency"], equals: subject.currency } },
          { value: { path: ["amountCents"], equals: amountCents } },
          {
            OR: nearbyDates(subject.date).map((date) => ({
              value: { path: ["expenseDate"], equals: date },
            })),
          },
        ],
      });
    }
    if (!predicates.length) {
      return [];
    }
    const rows = await getPrismaClient(this.prisma, tx).extKv.findMany({
      where: {
        tenantId: scope.tenantId,
        moduleId: "expenses.receipt-email",
        scope: `drafts:${scope.workspaceId}`,
        OR: predicates,
        value: { path: ["submittedExpenseId"], not: Prisma.AnyNull },
        ...(subject.source.kind === "RECEIPT" ? { key: { not: subject.source.id } } : {}),
      },
      select: { value: true },
    });
    return rows.flatMap(({ value }) => {
      const draft = ExpenseReceiptDraftSchema.parse(value);
      return draft.submittedExpenseId ? [this.facts(draft, matching.get(draft.id))] : [];
    });
  }

  private facts(draft: ExpenseReceiptDraft, sha256: string | undefined): SpendFacts {
    return {
      source: { kind: "RECEIPT", id: draft.id },
      basis: [
        draft.merchant,
        draft.expenseDate,
        draft.currency,
        draft.amountCents,
        draft.category,
        draft.claimantUserId,
      ],
      partyId: null,
      partyName: draft.merchant,
      invoiceNumber: null,
      date: draft.expenseDate,
      currency: draft.currency,
      amount: draft.amountCents,
      scale: receiptAmountScale,
      hashes: sha256 ? [sha256] : [],
      reasons: sha256 ? [] : ["MISSING_EVIDENCE"],
    };
  }
}
