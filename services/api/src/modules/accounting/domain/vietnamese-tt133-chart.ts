import type { TemplateAccount } from "./accounting.types";

// Domestic-VND service SME pilot subset of Circular 133/2016/TT-BTC, Appendix I.
export const VIETNAMESE_TT133_SERVICE_CHART: readonly TemplateAccount[] = [
  { code: "1111", name: "Tiền mặt bằng đồng Việt Nam", type: "Asset", systemAccountKey: "Cash" },
  {
    code: "1121",
    name: "Tiền gửi ngân hàng bằng đồng Việt Nam",
    type: "Asset",
    systemAccountKey: "Bank",
  },
  { code: "131", name: "Phải thu của khách hàng", type: "Asset", systemAccountKey: "AR" },
  {
    code: "1331",
    name: "Thuế GTGT được khấu trừ của hàng hóa, dịch vụ",
    type: "Asset",
    systemAccountKey: "InputVat",
  },
  { code: "331", name: "Phải trả cho người bán", type: "Liability", systemAccountKey: "AP" },
  { code: "33311", name: "Thuế GTGT đầu ra", type: "Liability", systemAccountKey: "OutputVat" },
  {
    code: "4111",
    name: "Vốn góp của chủ sở hữu",
    type: "Equity",
    systemAccountKey: "OwnersEquity",
  },
  {
    code: "4211",
    name: "Lợi nhuận sau thuế chưa phân phối năm trước",
    type: "Equity",
    systemAccountKey: "RetainedEarnings",
  },
  { code: "4212", name: "Lợi nhuận sau thuế chưa phân phối năm nay", type: "Equity" },
  { code: "5113", name: "Doanh thu cung cấp dịch vụ", type: "Income", systemAccountKey: "Revenue" },
  {
    code: "6422",
    name: "Chi phí quản lý doanh nghiệp",
    type: "Expense",
    systemAccountKey: "OperatingExpense",
  },
];
