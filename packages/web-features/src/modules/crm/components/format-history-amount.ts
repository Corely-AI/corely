import { CurrencyCodeSchema } from "@corely/contracts";

export function formatHistoryAmount(cents: number, currency: string, locale: string) {
  const code = CurrencyCodeSchema.safeParse(currency);
  if (!code.success) {
    return (
      new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
        cents / 100
      ) +
      " " +
      (currency.trim() || "—")
    );
  }
  return new Intl.NumberFormat(locale, { style: "currency", currency: code.data }).format(
    cents / 100
  );
}
