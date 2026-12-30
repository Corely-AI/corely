import { randomUUID } from "node:crypto";
import { PrismaExtKvAdapter, PrismaService } from "@corely/data";
import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { ExpenseReceiptDocumentsPort } from "../../../documents/public";
import type { ClaimAccessService } from "../../application/claims/claim-access.service";
import { ClaimPaymentSource } from "../../application/claims/claim-payment-source";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import { ExtExpenseClaimRepository } from "../../infrastructure/claims/ext-expense-claim-repository";

const database = process.env.PAYMENT_BATCH_TEST_DATABASE_URL;

describe.skipIf(!database)("payment batch claim candidates", () => {
  it("advances past an edited anchor and rejects blank payees and invalid legacy currencies", async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      target.pathname !== "/corely_951_test"
    ) {
      throw new Error("Use a disposable local corely_951_test database");
    }
    process.env.DATABASE_URL = database;
    const prisma = new PrismaService();
    const repo = new ExtExpenseClaimRepository(prisma, new PrismaExtKvAdapter(prisma));
    const actor = { tenantId: randomUUID(), workspaceId: randomUUID(), userId: "bookkeeper" };
    const reader = new ClaimPaymentSource(
      repo,
      mock<ClaimAccessService>(),
      mock<ExpenseReceiptDocumentsPort>()
    );
    const now = new Date().toISOString();
    const facts = {
      merchant: "Synthetic merchant",
      expenseDate: "2026-12-10",
      amountCents: 5000,
      currency: "EUR",
      category: "travel",
      purpose: "Synthetic travel expense",
      allocation: [],
      missingReceiptReason: null,
    } as const;
    const draft: ExpenseClaimRecord["draft"] = {
      ...facts,
      allocation: [],
      paidPersonally: true,
      overLimitReason: null,
    };
    const original: ExpenseClaimRecord = {
      id: randomUUID(),
      claimantUserId: "employee",
      staffId: "synthetic-staff",
      employeeName: "Synthetic employee",
      status: "APPROVED",
      version: 3,
      draft,
      receipts: [],
      submissions: [
        {
          number: 1,
          version: 2,
          submittedAt: now,
          facts: { ...facts, allocation: [] },
          allocationLabels: [],
          receipts: [],
          exceptions: [],
        },
      ],
      history: [
        {
          action: "APPROVE",
          version: 3,
          at: now,
          note: null,
          actorName: null,
          acceptedExceptions: [],
        },
      ],
      approval: null,
      reimbursements: [],
      exportedLines: [],
      createdAt: now,
      updatedAt: now,
    };
    const copies = Array.from({ length: 28 }, () => ({ ...original, id: randomUUID() }));
    try {
      await prisma.$connect();
      await repo.transaction(actor, async (tx) => {
        for (const claim of [original, ...copies]) {
          await repo.save(actor, claim, tx);
        }
      });
      const first = await reader.list(actor);
      expect(first.lines).toHaveLength(25);
      expect(first.nextCursor).toBe(first.lines.at(-1)?.source.id);

      const anchor = (await repo.get(actor, first.nextCursor!))!;
      const edited = (await repo.get(actor, first.lines[0].source.id))!;
      await repo.transaction(actor, async (tx) => {
        await repo.save(actor, { ...anchor, status: "WITHDRAWN" }, tx);
        await repo.save(actor, { ...edited, employeeName: "  ", version: edited.version + 1 }, tx);
      });
      const second = await reader.list(actor, first.nextCursor!);
      expect(second.nextCursor).toBeNull();
      expect(second.lines).toHaveLength(4);
      expect(new Set([...first.lines, ...second.lines].map(({ source }) => source.id))).toEqual(
        new Set([original, ...copies].map(({ id }) => id))
      );
      await expect(reader.find(actor, edited.id)).resolves.toMatchObject({
        payee: null,
        issue: "MISSING_PAYEE",
      });

      const legacy = { ...original, id: randomUUID() };
      legacy.submissions = legacy.submissions.map((submission) => ({
        ...submission,
        facts: { ...submission.facts, currency: "EU" },
      }));
      await repo.transaction(actor, (tx) => repo.save(actor, legacy, tx));
      const listed = await reader.list(actor);
      expect(listed.lines.find(({ source }) => source.id === legacy.id)).toMatchObject({
        currency: null,
        scale: null,
        issue: "INVALID_CURRENCY",
      });
      await expect(reader.find(actor, legacy.id)).resolves.toMatchObject({
        issue: "INVALID_CURRENCY",
      });
    } finally {
      await prisma.extKv.deleteMany({ where: { tenantId: actor.tenantId } });
      await prisma.$disconnect();
    }
  });
});
