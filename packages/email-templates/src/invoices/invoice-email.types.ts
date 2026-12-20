export type InvoiceEmailProps = {
  invoiceNumber: string;
  companyName: string;
  dueDate: string;
  totalAmount: string;
  currency: string;
  customerName: string;
  customMessage?: string | undefined;
  lines: Array<{
    description: string;
    quantity: number;
    unitPrice: string;
    amount: string;
  }>;
  paymentDetails?: {
    method?: string | undefined;
    accountHolderName?: string | undefined;
    iban?: string | undefined;
    bic?: string | undefined;
    bankName?: string | undefined;
    referenceText?: string | undefined;
    instructions?: string | undefined;
  };
  viewInvoiceUrl?: string | undefined;
  hasPdfAttachment?: boolean | undefined;
  locale?: string | undefined;
};
