import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { invoiceAccountantExportFilename, type InvoiceDto } from "@corely/contracts";
import { SessionRequestError } from "@corely/web-shared/session/session-client";
import { useInvoicesApi } from "../invoice-runtime";
import { invoiceActionError } from "../utils/invoice-action-error";
import { downloadInvoiceExportCsv, downloadInvoiceFile } from "../utils/invoice-export";

export function useInvoiceExports() {
  const invoicesApi = useInvoicesApi();
  const { t, i18n } = useTranslation();

  return useCallback(
    async (action: "export" | "export_accountant", invoice: InvoiceDto) => {
      if (action === "export") {
        downloadInvoiceExportCsv(invoice, i18n.language);
        toast.success(t("common.success"));
        return;
      }

      try {
        const archive = await invoicesApi.downloadAccountantExport(invoice.id);
        downloadInvoiceFile(archive, invoiceAccountantExportFilename(invoice.number ?? invoice.id));
        toast.success(t("invoices.accountantExport.downloaded"));
      } catch (error) {
        const status = error instanceof SessionRequestError ? error.status : undefined;
        const fallback =
          status === 400
            ? t("invoices.accountantExport.unsupported")
            : status === 409
              ? t("invoices.accountantExport.pdfUnavailable")
              : t("invoices.errors.actionFailed");
        toast.error(invoiceActionError(error, fallback));
      }
    },
    [i18n.language, invoicesApi, t]
  );
}
