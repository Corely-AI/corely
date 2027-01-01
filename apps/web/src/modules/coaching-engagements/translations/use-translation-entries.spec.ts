import { describe, expect, it } from "vitest";
import { toTranslationEntries } from "./use-translation-entries";

const find = (entries: ReturnType<typeof toTranslationEntries>, key: string) =>
  entries.find((entry) => entry.key === key);

describe("toTranslationEntries", () => {
  it("separates shipped, missing, approved and outdated texts", () => {
    const [first] = toTranslationEntries(() => undefined, []);
    const key = first.key;
    expect(first.state).toBe("missing");
    expect(
      find(
        toTranslationEntries(() => "Hallo", []),
        key
      )
    ).toMatchObject({
      state: "shipped",
      current: "Hallo",
    });
    const approve = (source: string) =>
      find(
        toTranslationEntries(() => "Hallo", [{ key, source, text: "Servus" }]),
        key
      );
    expect(approve(first.source)).toMatchObject({ state: "approved", current: "Servus" });
    expect(approve("Old text")).toMatchObject({ state: "outdated", current: "Hallo" });
  });

  it("offers only coaching texts, with client pages kept apart", () => {
    const entries = toTranslationEntries(() => undefined, []);
    expect(find(entries, "coachingDocuments.title")?.area).toBe("client");
    expect(find(entries, "ui.coaching-booking.confirmed")?.area).toBe("client");
    expect(find(entries, "coaching.programme.title")?.area).toBe("app");
    expect(entries.some(({ key }) => key.startsWith("invoices."))).toBe(false);
  });
});
