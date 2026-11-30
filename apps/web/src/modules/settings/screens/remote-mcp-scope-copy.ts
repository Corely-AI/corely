import type { CorelyLocale, RemoteMcpScope } from "@corely/contracts";

const permissions = {
  en: {
    "tasks.read": "Read summaries of visible Daily Work tasks",
    "invoices.read": "Read summaries of visible invoices",
    "invoices.write": "Propose invoice draft changes for your confirmation in Backoffice",
    "expenses.read": "Read summaries of visible expenses",
    "expenses.write": "Propose expense draft changes for your confirmation in Backoffice",
  },
  de: {
    "tasks.read": "Sichtbare Daily-Work-Aufgaben zusammengefasst lesen",
    "invoices.read": "Sichtbare Rechnungen zusammengefasst lesen",
    "invoices.write": "Änderungen an Rechnungsentwürfen zur Bestätigung in Backoffice vorschlagen",
    "expenses.read": "Sichtbare Ausgaben zusammengefasst lesen",
    "expenses.write": "Änderungen an Ausgabenentwürfen zur Bestätigung in Backoffice vorschlagen",
  },
  vi: {
    "tasks.read": "Đọc bản tóm tắt công việc hằng ngày có thể xem",
    "invoices.read": "Đọc bản tóm tắt hóa đơn có thể xem",
    "invoices.write": "Đề xuất thay đổi bản nháp hóa đơn để bạn xác nhận trong Backoffice",
    "expenses.read": "Đọc bản tóm tắt các khoản chi có thể xem",
    "expenses.write": "Đề xuất thay đổi bản nháp khoản chi để bạn xác nhận trong Backoffice",
  },
} satisfies Partial<Record<CorelyLocale, Record<RemoteMcpScope, string>>>;

export function remoteMcpScopeCopy(locale: CorelyLocale, scope: RemoteMcpScope): string {
  const localized = permissions[locale as keyof typeof permissions] ?? permissions.en;
  return localized[scope];
}
