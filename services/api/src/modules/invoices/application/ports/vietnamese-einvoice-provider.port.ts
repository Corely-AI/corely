export interface VietnameseEInvoiceParty {
  name: string;
  address: string;
  taxCode: string;
}

export interface VietnameseEInvoiceProviderInput {
  refId: string;
  issueDate: string;
  series: string;
  seller: VietnameseEInvoiceParty;
  buyer: VietnameseEInvoiceParty;
  paymentMethod: "BANK_TRANSFER" | "CASH";
  subtotal: number;
  tax: number;
  total: number;
  totalAmountInWords: string;
  lines: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    net: number;
    tax: number;
    kind: "STANDARD" | "REDUCED" | "EXEMPT";
    rateBps: number;
  }>;
  replaces?: {
    series: string;
    issueDate: string;
    number: string;
    reason: string;
  };
}

export type VietnameseEInvoiceProviderResult =
  | { status: "NOT_VISIBLE" }
  | {
      status: "SUBMITTED" | "REJECTED";
      transactionId?: string;
      number?: string;
      code?: string;
    }
  | {
      status: "ACCEPTED";
      transactionId: string;
      authorityCode: string;
      number?: string;
      referenceType?: number;
    };

export abstract class VietnameseEInvoiceProviderPort {
  abstract readonly available: boolean;
  abstract submit(
    input: VietnameseEInvoiceProviderInput
  ): Promise<VietnameseEInvoiceProviderResult>;
  abstract lookup(refId: string): Promise<VietnameseEInvoiceProviderResult>;
  abstract downloadXml(transactionId: string): Promise<Buffer>;
}

export class VietnameseEInvoiceProviderUncertain extends Error {
  constructor() {
    super("MISA has not confirmed the result. Reconcile with the original reference.");
  }
}
