import {
  FINANCE_OBJECT_STORAGE,
  FINANCE_PRIVATE_ORIGINALS,
} from "../../../../shared/infrastructure/document-object-storage";
import { Inject, Injectable } from "@nestjs/common";
import { PrismaService } from "@corely/data";
import type { GcsObjectStorageAdapter } from "@corely/storage";
import { EXPENSE_RECEIPT_DOCUMENT_PREFIX } from "@corely/domain";
import type { TransactionContext } from "@corely/kernel";
import type {
  ExpenseReceiptDocumentOwner,
  ExpenseReceiptDocumentsPort,
} from "../../application/ports/expense-receipt-documents.port";
import type { StagedVendorBillDocument } from "../../application/ports/vendor-bill-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

@Injectable()
export class ExpenseReceiptDocumentsAdapter implements ExpenseReceiptDocumentsPort {
  constructor(
    @Inject(FINANCE_PRIVATE_ORIGINALS) private readonly originals: PrivateEmailOriginalsAdapter,
    private readonly prisma: PrismaService,
    @Inject(FINANCE_OBJECT_STORAGE)
    private readonly storage: Pick<GcsObjectStorageAdapter, "deleteObjectsByPrefix">
  ) {}

  stage(
    owner: ExpenseReceiptDocumentOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId?: string
  ) {
    return this.originals.stage(
      { ...owner, id: owner.receiptId },
      input,
      "receipt-originals",
      attemptId
    );
  }

  register(
    owner: ExpenseReceiptDocumentOwner,
    document: StagedVendorBillDocument,
    tx: TransactionContext
  ) {
    return this.originals.register(
      { ...owner, id: owner.receiptId },
      document,
      tx,
      `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${owner.receiptId}`
    );
  }

  read(owner: ExpenseReceiptDocumentOwner) {
    return this.originals.read(
      { ...owner, id: owner.receiptId },
      `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${owner.receiptId}`
    );
  }

  async discardUnregistered(owner: ExpenseReceiptDocumentOwner) {
    // A commit can succeed even when its caller sees an error. Verify registration before removal.
    const registered = await this.prisma.document.findFirst({
      where: {
        id: `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${owner.receiptId}`,
        tenantId: owner.tenantId,
      },
      select: { id: true },
    });
    if (!registered) {
      await this.storage.deleteObjectsByPrefix({
        tenantId: owner.tenantId,
        prefix: this.originals.directory({ ...owner, id: owner.receiptId }, "receipt-originals"),
      });
    }
  }

  discardUnregisteredAttempt(owner: ExpenseReceiptDocumentOwner, attemptId: string) {
    return this.originals.discardUnregisteredAttempt(
      { ...owner, id: owner.receiptId },
      "receipt-originals",
      attemptId
    );
  }

  hasRegisteredOriginal(owner: ExpenseReceiptDocumentOwner, tx: TransactionContext) {
    return this.originals.hasRegisteredOriginal(
      { ...owner, id: owner.receiptId },
      `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${owner.receiptId}`,
      tx
    );
  }

  downloadUrl(owner: ExpenseReceiptDocumentOwner) {
    return this.originals.downloadUrl(
      { ...owner, id: owner.receiptId },
      `${EXPENSE_RECEIPT_DOCUMENT_PREFIX}${owner.receiptId}`
    );
  }
}
