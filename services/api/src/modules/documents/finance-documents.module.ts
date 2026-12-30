import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { InvoicePdfStorageModule } from "../../shared/infrastructure/invoice-pdf-storage.module";
import { ExpensesModule } from "../expenses/expenses.module";
import { ExpenseClaimsModule } from "../expenses/expense-claims.module";
import { ExpenseReceiptEmailModule } from "../expenses/expense-receipt-email.module";
import { IdentityModule } from "../identity";
import { InvoicesModule } from "../invoices/invoices.module";
import { PlatformModule } from "../platform";
import { PurchasingModule } from "../purchasing/purchasing.module";
import { VendorBillLinkModule } from "../purchasing/vendor-bill-link.module";
import { WorkspacesModule } from "../workspaces";
import { FinanceDocumentsController } from "./adapters/http/finance-documents.controller";
import { FinanceDocumentsCatalog } from "./application/finance-documents-catalog";
import { FINANCE_DOCUMENT_FILES } from "./application/ports/finance-document-files.port";
import { FinancePaymentPdf } from "./application/finance-payment-pdf";
import { DocumentsModule } from "./documents.module";
import { FinanceDocumentFiles } from "./infrastructure/prisma/finance-document-files";

@Module({
  imports: [
    DataModule,
    DocumentsModule,
    InvoicePdfStorageModule,
    ExpenseClaimsModule,
    ExpensesModule,
    ExpenseReceiptEmailModule,
    IdentityModule,
    InvoicesModule,
    PlatformModule,
    PurchasingModule,
    VendorBillLinkModule,
    WorkspacesModule,
  ],
  providers: [
    FinanceDocumentsCatalog,
    FinancePaymentPdf,
    { provide: FINANCE_DOCUMENT_FILES, useClass: FinanceDocumentFiles },
  ],
  controllers: [FinanceDocumentsController],
})
export class FinanceDocumentsModule {}
