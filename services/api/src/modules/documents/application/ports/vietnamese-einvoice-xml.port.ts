import type { TransactionContext } from "@corely/kernel";

export type VietnameseEInvoiceXmlScope = {
  tenantId: string;
  workspaceId: string;
  invoiceId: string;
};
export type StagedVietnameseEInvoiceXml = {
  filename: string;
  contentType: string;
  sizeBytes: number;
  objectKey: string;
};

export abstract class VietnameseEInvoiceXmlPort {
  abstract stage(
    owner: VietnameseEInvoiceXmlScope,
    bytes: Buffer
  ): Promise<StagedVietnameseEInvoiceXml>;
  abstract register(
    owner: VietnameseEInvoiceXmlScope,
    artifact: StagedVietnameseEInvoiceXml,
    tx: TransactionContext
  ): Promise<void>;
  abstract read(owner: VietnameseEInvoiceXmlScope): Promise<Buffer | null>;
}
