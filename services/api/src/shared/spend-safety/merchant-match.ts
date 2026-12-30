const DAY_MS = 24 * 60 * 60 * 1000;
const LEGAL_FORMS = new Set([
  "gmbh",
  "ag",
  "kg",
  "ug",
  "mbh",
  "co",
  "se",
  "ltd",
  "inc",
  "llc",
  "bv",
]);

/** The day itself and its neighbours: receipt and card statement can differ by one day. */
export const nearbyDates = (date: string) =>
  [-1, 0, 1].map((days) =>
    new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
  );

const words = (merchant: string) =>
  new Set(
    merchant
      .toLowerCase()
      .replace(/đ/g, "d")
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word && !LEGAL_FORMS.has(word))
  );

/** "DB Vertrieb GmbH" and "DB Vertrieb" are alike; "Deutsche Bahn" and "Deutsche Post" are not. */
export function similarMerchant(left: string, right: string) {
  const [small, large] = [words(left), words(right)].sort((a, b) => a.size - b.size);
  return small.size > 0 && [...small].every((word) => large.has(word));
}
