import catalog from "./locales/customer-support-email-copy.json";

export function customerEmailCopy(locale: string) {
  return catalog[locale as keyof typeof catalog] ?? catalog.en;
}
