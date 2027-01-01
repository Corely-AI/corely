import { beforeAll, describe, expect, it } from "vitest";
import i18n from "./index";
import { applyCatalogOverrides, listCatalogTexts, loadShippedText } from "./catalog-overrides";
import de from "./locales/de.json";
import en from "./locales/en.json";

const key = "coachingDocuments.title";
const source = en.coachingDocuments.title;
const shipped = de.coachingDocuments.title;

describe("catalog overrides", () => {
  beforeAll(() => i18n.changeLanguage("de"));

  it("shows an approved text and restores the shipped one after withdrawal", async () => {
    await applyCatalogOverrides("de", [{ key, source, text: "Deine Unterlagen" }]);
    expect(i18n.t(key)).toBe("Deine Unterlagen");
    expect((await loadShippedText("de"))(key)).toBe(shipped);

    await applyCatalogOverrides("de", []);
    expect(i18n.t(key)).toBe(shipped);
  });

  it("ignores an approval whose English source changed", async () => {
    await applyCatalogOverrides("de", [{ key, source: "Older English", text: "Veraltet" }]);
    expect(i18n.t(key)).toBe(shipped);
  });

  it("fills a text the language does not ship, and keeps reporting it as missing", async () => {
    await i18n.changeLanguage("es");
    const shippedText = await loadShippedText("es");
    expect(shippedText(key)).toBeUndefined();

    await applyCatalogOverrides("es", [{ key, source, text: "Tus documentos" }]);
    expect(i18n.t(key)).toBe("Tus documentos");
    expect(shippedText(key)).toBeUndefined();

    await applyCatalogOverrides("es", []);
    expect(i18n.t(key)).toBe(source);
    expect(shippedText(key)).toBeUndefined();
  });

  it("lists nested texts by their full key", () => {
    expect(listCatalogTexts({ a: { b: "one" }, c: "two" })).toEqual([
      { key: "a.b", text: "one" },
      { key: "c", text: "two" },
    ]);
  });
});
