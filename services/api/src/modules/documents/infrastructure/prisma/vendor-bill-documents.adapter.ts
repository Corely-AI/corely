import { FINANCE_OBJECT_STORAGE } from "../../../../shared/infrastructure/document-object-storage";
import { Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { PrismaService } from "@corely/data";
import { VENDOR_BILL_DOCUMENT_PREFIX } from "@corely/domain";
import type { ObjectStoragePort, TransactionContext } from "@corely/kernel";
import { InvoicePdfStorage } from "../../../../shared/infrastructure/invoice-pdf-storage.module";
import type {
  StagedVendorBillDocument,
  VendorBillDocumentOwner,
  VendorBillDocumentsPort,
} from "../../application/ports/vendor-bill-documents.port";
import { PrivateEmailOriginalsAdapter } from "./private-email-originals.adapter";

@Injectable()
export class VendorBillDocumentsAdapter implements VendorBillDocumentsPort {
  private readonly originals: PrivateEmailOriginalsAdapter;

  constructor(
    prisma: PrismaService,
    @Inject(FINANCE_OBJECT_STORAGE) storage: ObjectStoragePort,
    env: EnvService,
    fileStorage?: InvoicePdfStorage
  ) {
    this.originals = new PrivateEmailOriginalsAdapter(prisma, storage, env, fileStorage);
  }

  stage(
    owner: VendorBillDocumentOwner,
    input: { filename: string; contentType: string; bytes: Buffer },
    attemptId?: string
  ) {
    return this.originals.stage({ ...owner, id: owner.billId }, input, "bill-originals", attemptId);
  }

  discardUnregisteredAttempt(owner: VendorBillDocumentOwner, attemptId: string) {
    return this.originals.discardUnregisteredAttempt(
      { ...owner, id: owner.billId },
      "bill-originals",
      attemptId
    );
  }

  register(
    owner: VendorBillDocumentOwner,
    document: StagedVendorBillDocument,
    tx: TransactionContext
  ) {
    return this.originals.register(
      { ...owner, id: owner.billId },
      document,
      tx,
      `${VENDOR_BILL_DOCUMENT_PREFIX}${owner.billId}`
    );
  }

  downloadUrl(owner: VendorBillDocumentOwner) {
    return this.originals.downloadUrl(
      { ...owner, id: owner.billId },
      `${VENDOR_BILL_DOCUMENT_PREFIX}${owner.billId}`
    );
  }

  read(owner: VendorBillDocumentOwner, maxBytes: number) {
    return this.originals.readWithType(
      { ...owner, id: owner.billId },
      `${VENDOR_BILL_DOCUMENT_PREFIX}${owner.billId}`,
      maxBytes
    );
  }
}
