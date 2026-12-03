import type { CrmImportMapping } from "@corely/contracts";

export function importDecimalCents(
  text: string,
  format: CrmImportMapping["decimalFormat"],
  maxCents = Number.MAX_SAFE_INTEGER
): number {
  const pattern =
    format === "COMMA"
      ? /^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)(?:,[0-9]{1,2})?$/
      : /^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?$/;
  if (!pattern.test(text)) {
    throw new Error(
      "Use a nonnegative amount with at most two decimal places in the selected format"
    );
  }
  const normalized =
    format === "COMMA" ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  const [whole, fraction = ""] = normalized.split(".");
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (cents > BigInt(maxCents)) {
    throw new Error("Amount exceeds the supported range");
  }
  return Number(cents);
}
export function importCalendarDate(text: string, format: CrmImportMapping["dateFormat"]): string {
  const parts =
    format === "ISO"
      ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
      : /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(text);
  if (!parts) {
    throw new Error("Use the selected date format");
  }
  const year = Number(format === "ISO" ? parts[1] : parts[4]);
  const month = Number(format === "ISO" ? parts[2] : format === "DMY" ? parts[3] : parts[1]);
  const day = Number(format === "ISO" ? parts[3] : format === "DMY" ? parts[1] : parts[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1000 ||
    year > 9999 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error("Invalid calendar date");
  }
  return (
    String(year).padStart(4, "0") +
    "-" +
    String(month).padStart(2, "0") +
    "-" +
    String(day).padStart(2, "0")
  );
}
