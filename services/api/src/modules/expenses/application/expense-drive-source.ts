import { Inject, Injectable } from "@nestjs/common";
import { stableDigest } from "../../../shared/utils/stable-digest";
import { matchesReceiptAttachment } from "../../../shared/inbound-email/receipt-attachment";
import {
  EXPENSE_RECEIPT_DOCUMENTS,
  ExpenseLinkedOriginals,
  type ExpenseReceiptDocumentsPort,
} from "../../documents/public";
import type {
  DriveSourceActor,
  DriveSourceReader,
} from "../../integrations/public/drive-filing-source";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PrismaExpenseReceiptDraftStore } from "../infrastructure/adapters/prisma-expense-receipt-draft-store";
import { GetExpenseUseCase } from "./use-cases/get-expense.usecase";

const media = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" } as const;

@Injectable()
export class ExpenseDriveSource implements DriveSourceReader {
  readonly kind = "expense";

  constructor(
    private readonly expenses: GetExpenseUseCase,
    private readonly receipts: PrismaExpenseReceiptDraftStore,
    private readonly linked: ExpenseLinkedOriginals,
    private readonly authorize: AuthorizeWorkspaceUseCase,
    @Inject(EXPENSE_RECEIPT_DOCUMENTS) private readonly documents: ExpenseReceiptDocumentsPort
  ) {}

  async approved(scope: DriveSourceActor, id: string) {
    const expense = await this.expenses.execute({ expenseId: id }, scope);
    if (expense.tenantId !== scope.workspaceId || !["APPROVED", "PAID"].includes(expense.status)) {
      return null;
    }
    const date = expense.issuedAt.toISOString().slice(0, 10);
    const facts = {
      expenseId: id,
      date,
      merchant: expense.merchant,
      amount: expense.totalCents,
      currency: expense.currency,
    };
    const draft = await this.receipts.find(scope, id);
    if (!draft) {
      const files = await this.linked.forExpense(scope.tenantId, expense.id);
      return {
        revision: stableDigest({ facts, originalIds: files.map((file) => [file.id, file.sha256]) }),
        date,
        reference: expense.id,
        files: files.map((file) => ({
          key: file.id,
          kind: "original" as const,
          extension: media[file.contentType as keyof typeof media] ?? "bin",
          read: file.read,
        })),
      };
    }
    if (
      draft.submittedExpenseId !== id ||
      (draft.claimantUserId !== scope.userId && !(await this.authorize.execute(scope)).canManage)
    ) {
      return null;
    }
    const owner = { ...scope, receiptId: id };
    const suffix = draft.filename.toLowerCase().split(".").at(-1);
    return {
      revision: stableDigest({ facts, original: draft.filename }),
      date,
      reference: expense.id,
      files: [
        {
          key: "original",
          kind: "original" as const,
          extension:
            suffix === "jpeg"
              ? "jpg"
              : suffix && ["pdf", "png", "jpg"].includes(suffix)
                ? suffix
                : "bin",
          read: async () => {
            const bytes = await this.documents.read(owner);
            if (!bytes) {
              return null;
            }
            for (const contentType of Object.keys(media) as Array<keyof typeof media>) {
              if (matchesReceiptAttachment(contentType, bytes)) {
                return { bytes, contentType };
              }
            }
            return null;
          },
        },
      ],
    };
  }
}
