import type { ApprovedCoachingTranslation, CorelyLocale } from "@corely/contracts";
import i18n from "./index";
import en from "./locales/en.json";
import { loadSharedCatalog } from "./resources";

type Overrides = readonly ApprovedCoachingTranslation[];

/** Shipped text of every key that an override has replaced. The store edits catalogs in place. */
const originals = new Map<CorelyLocale, Map<string, string | undefined>>();

export function readCatalogText(catalog: unknown, key: string): string | undefined {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined,
      catalog
    );
  return typeof value === "string" ? value : undefined;
}

export function listCatalogTexts(catalog: object, prefix = ""): { key: string; text: string }[] {
  return Object.entries(catalog).flatMap(([name, value]: [string, unknown]) => {
    const key = prefix + name;
    if (typeof value === "string") {
      return [{ key, text: value }];
    }
    return value && typeof value === "object" ? listCatalogTexts(value, `${key}.`) : [];
  });
}

/** The text shipped with Corely, without workspace overrides. */
export async function loadShippedText(locale: CorelyLocale) {
  const catalog = await loadSharedCatalog(locale);
  return (key: string) => {
    const replaced = originals.get(locale);
    return replaced?.has(key) ? replaced.get(key) : readCatalogText(catalog, key);
  };
}

/**
 * Shows approved workspace translations. An override stops applying when its English source
 * changes, and a removed override restores the shipped text.
 */
export async function applyCatalogOverrides(locale: CorelyLocale, overrides: Overrides) {
  await i18n.loadLanguages(locale);
  const replaced = originals.get(locale) ?? new Map<string, string | undefined>();
  const current = overrides.filter(({ key, source }) => readCatalogText(en, key) === source);
  const active = new Set(current.map(({ key }) => key));
  const changes: Record<string, string> = {};
  for (const [key, text] of replaced) {
    if (!active.has(key)) {
      changes[key] = text ?? readCatalogText(en, key) ?? key;
    }
  }
  for (const { key, text } of current) {
    if (!replaced.has(key)) {
      const shipped: unknown = i18n.getResource(locale, "translation", key);
      replaced.set(key, typeof shipped === "string" ? shipped : undefined);
    }
    changes[key] = text;
  }
  originals.set(locale, replaced);
  if (Object.keys(changes).length) {
    i18n.addResources(locale, "translation", changes);
  }
}
