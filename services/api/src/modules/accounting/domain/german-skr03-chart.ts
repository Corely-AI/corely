import type { TemplateAccount } from "./accounting.types";

// Service-company subset of the DATEV SKR03 standard chart (Prozessgliederungsprinzip).
// System account keys bind the ledger automation already used by Corely postings.
// The chart is versioned through GERMAN_ACCOUNTING_PROFILE_VERSION; extend it only with a new version.
export const GERMAN_SKR03_SERVICE_CHART: readonly TemplateAccount[] = [
  // Klasse 0 – Anlage- und Kapitalkonten
  { code: "0800", name: "Gezeichnetes Kapital", type: "Equity", systemAccountKey: "OwnersEquity" },
  {
    code: "0860",
    name: "Gewinnvortrag vor Verwendung",
    type: "Equity",
    systemAccountKey: "RetainedEarnings",
  },
  { code: "0868", name: "Verlustvortrag vor Verwendung", type: "Equity" },

  // Klasse 1 – Finanz- und Privatkonten
  { code: "1000", name: "Kasse", type: "Asset", systemAccountKey: "Cash" },
  { code: "1200", name: "Bank", type: "Asset", systemAccountKey: "Bank" },
  {
    code: "1400",
    name: "Forderungen aus Lieferungen und Leistungen",
    type: "Asset",
    systemAccountKey: "AR",
  },
  { code: "1571", name: "Abziehbare Vorsteuer 7 %", type: "Asset" },
  {
    code: "1576",
    name: "Abziehbare Vorsteuer 19 %",
    type: "Asset",
    systemAccountKey: "InputVat",
  },
  {
    code: "1600",
    name: "Verbindlichkeiten aus Lieferungen und Leistungen",
    type: "Liability",
    systemAccountKey: "AP",
  },
  { code: "1771", name: "Umsatzsteuer 7 %", type: "Liability" },
  { code: "1776", name: "Umsatzsteuer 19 %", type: "Liability", systemAccountKey: "OutputVat" },
  { code: "1780", name: "Umsatzsteuer-Vorauszahlungen", type: "Liability" },

  // Klasse 3 – Wareneingangs- und Bestandskonten
  { code: "3200", name: "Wareneingang", type: "Expense", systemAccountKey: "COGS" },
  { code: "3980", name: "Bestand Waren", type: "Asset", systemAccountKey: "Inventory" },

  // Klasse 4 – Betriebliche Aufwendungen
  { code: "4210", name: "Miete (unbewegliche Wirtschaftsgüter)", type: "Expense" },
  { code: "4360", name: "Versicherungen", type: "Expense" },
  { code: "4600", name: "Werbekosten", type: "Expense" },
  {
    code: "4900",
    name: "Sonstige betriebliche Aufwendungen",
    type: "Expense",
    systemAccountKey: "OperatingExpense",
  },
  { code: "4910", name: "Porto", type: "Expense" },
  { code: "4920", name: "Telefon", type: "Expense" },
  { code: "4930", name: "Bürobedarf", type: "Expense" },
  { code: "4950", name: "Rechts- und Beratungskosten", type: "Expense" },
  { code: "4955", name: "Buchführungskosten", type: "Expense" },
  { code: "4970", name: "Nebenkosten des Geldverkehrs", type: "Expense" },

  // Klasse 8 – Erlöskonten
  { code: "8300", name: "Erlöse 7 % USt", type: "Income" },
  { code: "8400", name: "Erlöse 19 % USt", type: "Income", systemAccountKey: "Revenue" },

  // Klasse 9 – Vortragskonten
  { code: "9000", name: "Saldenvorträge, Sachkonten", type: "Equity" },
];

const GERMAN_MONTHS = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
] as const;

export const germanPeriodName = (year: number, monthIndex: number): string =>
  `${GERMAN_MONTHS[monthIndex]} ${year}`;
