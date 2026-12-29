import { Inject, Injectable } from "@nestjs/common";
import {
  EXPENSE_RECEIPT_DOCUMENTS,
  type ExpenseReceiptDocumentsPort,
} from "../../../documents/public";
import type {
  DriveSourceActor,
  DriveSourceReader,
} from "../../../integrations/public/drive-filing-source";
import { lastSubmission } from "../../domain/claims/expense-claim";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { receiptOwner } from "./expense-claims.usecase";

@Injectable()
export class ClaimDriveSource implements DriveSourceReader {
  readonly kind = "expense-claim";

  constructor(
    private readonly claims: ExpenseClaimRepository,
    @Inject(EXPENSE_RECEIPT_DOCUMENTS) private readonly documents: ExpenseReceiptDocumentsPort
  ) {}

  async approved(scope: DriveSourceActor, id: string) {
    const claim = await this.claims.get(scope, id);
    const submission = claim ? lastSubmission(claim) : undefined;
    if (claim?.status !== "APPROVED" || !submission) {
      return null;
    }
    const approval = [...claim.history].reverse().find((event) => event.action === "APPROVE");
    return {
      revision: String(submission.version),
      approvalVersion: approval?.version,
      date: submission.facts.expenseDate,
      reference: claim.id,
      files: submission.receipts.map((receipt) => ({
        key: receipt.id,
        kind: "original" as const,
        extension:
          receipt.mediaType === "application/pdf"
            ? "pdf"
            : receipt.mediaType === "image/png"
              ? "png"
              : "jpg",
        read: async () => {
          const bytes = await this.documents.read(receiptOwner(scope, id, receipt.id));
          return bytes ? { bytes, contentType: receipt.mediaType } : null;
        },
      })),
    };
  }
}
