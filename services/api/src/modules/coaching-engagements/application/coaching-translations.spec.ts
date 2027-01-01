import {
  CoachingTranslationKeySchema,
  CoachingTranslationLocaleSchema,
  keepsTranslationPlaceholders,
} from "@corely/contracts";
import { InMemoryExtKv } from "../testing/in-memory-ext-kv";
import type { AuditPort, UnitOfWorkPort } from "@corely/kernel";
import { beforeEach, describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import { CoachingTranslationStore } from "../infrastructure/persist/coaching-translation.store";
import { CoachingTranslations } from "./coaching-translations";

const scope = { tenantId: "tenant", workspaceId: "workspace", locale: "de" };
const key = "coachingDocuments.title";
const source = "Your {{count}} documents";
let id = 0;
let translations: CoachingTranslations;

beforeEach(() => {
  const uow = mock<UnitOfWorkPort>();
  uow.withinTransaction.mockImplementation((run) => run({} as never));
  translations = new CoachingTranslations(
    new CoachingTranslationStore(new InMemoryExtKv()),
    uow,
    mock<AuditPort>(),
    { now: () => new Date("2027-01-01T09:00:00Z") },
    { newId: () => `suggestion-${++id}` }
  );
});

describe("coaching translations", () => {
  it("applies nothing before a reviewer approves it", async () => {
    await translations.suggest(scope, { key, text: "Ihre {{count}} Dokumente" });
    await translations.suggest(scope, { key, text: "Ihre {{count}} Dokumente" });
    expect(await translations.approved(scope)).toEqual([]);
    const { suggestions } = await translations.workspace(scope);
    expect(suggestions).toHaveLength(1);

    const review = (text: string) =>
      translations.review(scope, suggestions[0].id, { decision: "approve", source, text }, "coach");
    await expect(review("Ihre Dokumente")).rejects.toThrow("placeholder");
    await review("Ihre {{count}} Unterlagen");
    expect(await translations.approved(scope)).toEqual([
      { key, source, text: "Ihre {{count}} Unterlagen" },
    ]);
    await expect(review("Ihre {{count}} Dokumente")).rejects.toThrow("already been reviewed");
    expect(await translations.approved({ ...scope, workspaceId: "other" })).toEqual([]);

    await translations.withdraw(scope, key, "coach");
    expect(await translations.approved(scope)).toEqual([]);
  });

  it("lets only one of two simultaneous reviews decide", async () => {
    await translations.suggest(scope, { key, text: "Ihre {{count}} Dokumente" });
    const [{ id: suggestionId }] = (await translations.workspace(scope)).suggestions;
    const approve = (text: string) =>
      translations.review(scope, suggestionId, { decision: "approve", source, text }, "coach");
    const results = await Promise.allSettled([
      approve("Ihre {{count}} Dokumente"),
      approve("Ihre {{count}} Unterlagen"),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { message: expect.stringContaining("already been reviewed") },
    });
  });

  it("keeps room for members when community suggestions reach their limit", async () => {
    const token = await translations.createLink(scope, "coach");
    const fromCommunity = (text: string) =>
      translations.suggestFromCommunity(scope, token, { key, text });
    for (let index = 0; index < 200; index++) {
      await fromCommunity(`Text ${index}`);
    }
    await expect(fromCommunity("One more")).rejects.toThrow("Too many suggestions");
    await translations.suggest(scope, { key, text: "Von einem Mitglied" });
    expect((await translations.workspace(scope)).suggestions).toHaveLength(201);
  });

  it("accepts community suggestions only through the current link", async () => {
    const input = { key, text: "Ihre {{count}} Dokumente", contributorName: "Mai" };
    const first = await translations.createLink(scope, "coach");
    const second = await translations.createLink(scope, "coach");
    await expect(translations.suggestFromCommunity(scope, first, input)).rejects.toThrow("link");
    await expect(
      translations.suggestFromCommunity({ ...scope, locale: "fr" }, second, input)
    ).rejects.toThrow("link");
    await translations.suggestFromCommunity(scope, second, input);
    expect((await translations.workspace(scope)).suggestions).toMatchObject([
      { origin: "community", contributorName: "Mai" },
    ]);
    await translations.revokeLink(scope, "coach");
    await translations.revokeLink(scope, "coach");
    await expect(translations.openCommunity(scope, second)).rejects.toThrow("link");
  });

  it("limits keys, languages and placeholders", () => {
    expect(CoachingTranslationKeySchema.safeParse("invoices.title").success).toBe(false);
    expect(CoachingTranslationKeySchema.safeParse("coaching.__proto__/x").success).toBe(false);
    expect(CoachingTranslationLocaleSchema.safeParse("en").success).toBe(false);
    expect(keepsTranslationPlaceholders("Hi", "Hallo $t(coaching.title)")).toBe(false);
    expect(keepsTranslationPlaceholders("{{a}} of {{b}}", "{{b}}: {{a}}")).toBe(true);
  });
});
