import { randomUUID } from "node:crypto";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import type { AuditPort } from "@corely/kernel";
import { expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import { CoachingTranslations } from "../application/coaching-translations";
import { CoachingTranslationStore } from "./persist/coaching-translation.store";

const databaseUrl = process.env.OPENBUK_TEST_DATABASE_URL;
const enabled = Boolean(
  databaseUrl && /^postgres(?:ql)?:\/\/[^/]+\/openbuk_test_[a-z0-9_]+(?:\?.*)?$/.test(databaseUrl)
);

it.skipIf(!enabled)("lets only one of two simultaneous reviews decide", async () => {
  process.env.DATABASE_URL = databaseUrl;
  const prisma = new PrismaService();
  const scope = { tenantId: randomUUID(), workspaceId: randomUUID(), locale: "de" };
  const key = "coachingDocuments.title";
  const store = new CoachingTranslationStore(new PrismaExtKvAdapter(prisma));
  const translations = new CoachingTranslations(
    store,
    new PrismaUnitOfWork(prisma),
    mock<AuditPort>(),
    { now: () => new Date() },
    { newId: () => randomUUID() }
  );
  try {
    await translations.suggest(scope, { key, text: "Ihre Dokumente" });
    const [{ id }] = (await translations.workspace(scope)).suggestions;

    // Both reviews read the suggestion before either of them removes it.
    let waiting = 2;
    let release = () => {};
    const bothRead = new Promise<void>((resolve) => (release = resolve));
    const read = store.suggestion.bind(store);
    store.suggestion = async (...input) => {
      const suggestion = await read(...input);
      if (--waiting === 0) {
        release();
      }
      await bothRead;
      return suggestion;
    };
    const approve = (text: string) =>
      translations.review(scope, id, { decision: "approve", source: "Your documents", text }, "c");
    const results = await Promise.allSettled([approve("Ihre Dokumente"), approve("Unterlagen")]);

    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { message: expect.stringContaining("already been reviewed") },
    });
    expect(await translations.approved(scope)).toHaveLength(1);
  } finally {
    await prisma.extKv.deleteMany({ where: { tenantId: scope.tenantId } });
    await prisma.$disconnect();
  }
});
