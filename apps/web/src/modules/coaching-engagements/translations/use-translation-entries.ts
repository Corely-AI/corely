import { useQuery } from "@tanstack/react-query";
import {
  coachingTranslationArea,
  type ApprovedCoachingTranslation,
  type CoachingTranslationArea,
  type CorelyLocale,
} from "@corely/contracts";
import {
  listCatalogTexts,
  loadShippedText,
} from "@corely/web-shared/shared/i18n/catalog-overrides";
import en from "@corely/web-shared/shared/i18n/locales/en.json";

export interface TranslationEntry {
  key: string;
  area: CoachingTranslationArea;
  source: string;
  /** What people see now: the approved text, the shipped text, or nothing in this language. */
  current?: string;
  state: "missing" | "outdated" | "shipped" | "approved";
}

const sources = listCatalogTexts(en).flatMap(({ key, text }) => {
  const area = coachingTranslationArea(key);
  return area && text ? [{ key, area, source: text }] : [];
});

export function toTranslationEntries(
  shippedText: (key: string) => string | undefined,
  approved: readonly ApprovedCoachingTranslation[]
): TranslationEntry[] {
  const approvals = new Map(approved.map((translation) => [translation.key, translation]));
  return sources.map((entry) => {
    const approval = approvals.get(entry.key);
    const shipped = shippedText(entry.key);
    if (approval?.source === entry.source) {
      return { ...entry, current: approval.text, state: "approved" };
    }
    if (approval) {
      return { ...entry, current: shipped, state: "outdated" };
    }
    return { ...entry, current: shipped, state: shipped ? "shipped" : "missing" };
  });
}

export function useTranslationEntries(
  locale: CorelyLocale,
  approved: readonly ApprovedCoachingTranslation[] | undefined
) {
  const shipped = useQuery({
    queryKey: ["coaching-translations", "shipped", locale],
    queryFn: async () => ({ read: await loadShippedText(locale) }),
    meta: { persist: false },
    gcTime: 0,
  });
  return {
    isError: shipped.isError,
    entries: shipped.data && approved && toTranslationEntries(shipped.data.read, approved),
  };
}
