import { randomUUID } from "node:crypto";
import {
  PrismaAuditAdapter,
  PrismaIdempotencyAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import {
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
} from "@corely/contracts";
import { FixedClock, NoopLogger, unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ClosePeriodUseCase } from "../application/use-cases/close-period.usecase";
import { CreateJournalEntryUseCase } from "../application/use-cases/create-journal-entry.usecase";
import { GetGeneralLedgerUseCase } from "../application/use-cases/get-general-ledger.usecase";
import { PostJournalEntryUseCase } from "../application/use-cases/post-journal-entry.usecase";
import { ReopenPeriodUseCase } from "../application/use-cases/reopen-period.usecase";
import { ReverseJournalEntryUseCase } from "../application/use-cases/reverse-journal-entry.usecase";
import { SetupAccountingUseCase } from "../application/use-cases/setup-accounting.usecase";
import { UpdateJournalEntryUseCase } from "../application/use-cases/update-journal-entry.usecase";
import { PrismaAccountingLedgerTransaction } from "../infrastructure/adapters/prisma-accounting-ledger-transaction";
import { PrismaAccountingSetupRepository } from "../infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import { PrismaAccountingReportQueryAdapter } from "../infrastructure/adapters/prisma-accounting-report-query.adapter";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../infrastructure/adapters/prisma-accounting-repository.adapter";

const url = process.env.ACCOUNTING_TEST_DATABASE_URL;
const enabled =
  !!url && /^postgres(?:ql)?:\/\/[^/]+\/corely_accounting_test_[a-z0-9_]+(?:\?.*)?$/.test(url);

describe.skipIf(!enabled)("atomic pilot ledger controls in PostgreSQL", () => {
  let prisma: PrismaService;
  const tenantIds: string[] = [];
  const now = new Date("2026-12-01T10:00:00.000Z");

  beforeAll(() => {
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    prisma = new PrismaService();
  });

  afterAll(async () => {
    const scope = { tenantId: { in: tenantIds } };
    try {
      await prisma.idempotencyKey.deleteMany({
        where: { OR: tenantIds.map((tenantId) => ({ key: { contains: tenantId } })) },
      });
      await prisma.auditLog.deleteMany({ where: scope });
      await prisma.journalEntry.deleteMany({ where: scope });
      await prisma.ledgerAccount.deleteMany({ where: scope });
      await prisma.accountingPeriod.deleteMany({ where: scope });
      await prisma.accountingSettings.deleteMany({ where: scope });
    } finally {
      try {
        await prisma.onModuleDestroy();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  async function fixture() {
    const tenantId = randomUUID();
    tenantIds.push(tenantId);
    const legalEntityId = randomUUID();
    const ctx = {
      tenantId,
      userId: "fixture-accountant",
      workspaceId: randomUUID(),
      metadata: { accountingLegalEntityId: legalEntityId },
    };
    const deps = {
      logger: new NoopLogger(),
      uow: new PrismaUnitOfWork(prisma),
      setupRepo: new PrismaAccountingSetupRepository(prisma),
      clock: new FixedClock(now),
      audit: new PrismaAuditAdapter(prisma),
      commands: new PrismaIdempotencyAdapter(prisma),
      ledgerTransaction: new PrismaAccountingLedgerTransaction(
        prisma,
        new PrismaUnitOfWork(prisma)
      ),
      idGenerator: { newId: randomUUID },
      settingsRepo: new PrismaAccountingSettingsRepository(prisma),
      entryRepo: new PrismaJournalEntryRepository(prisma),
      accountRepo: new PrismaLedgerAccountRepository(prisma),
      periodRepo: new PrismaAccountingPeriodRepository(prisma),
      reportQuery: new PrismaAccountingReportQueryAdapter(prisma),
    };
    const { accounts } = unwrap(
      await new SetupAccountingUseCase(deps).execute(
        {
          baseCurrency: "VND",
          fiscalYearStartMonthDay: "01-01",
          periodLockingEnabled: true,
          entryNumberPrefix: "JE",
          template: "minimal",
          vietnamesePilot: {
            legalEntityId,
            fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
            profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
            accountantConfirmed: true,
          },
        },
        ctx
      )
    );
    const settings = await deps.settingsRepo.findByTenant(tenantId);
    const debit = accounts.find((account) => account.type === "Asset");
    const credit = accounts.find((account) => account.type === "Income");
    const period = await deps.periodRepo.findPeriodContainingDate(tenantId, "2026-12-01");
    if (!settings || !debit || !credit || !period) {
      throw new Error("Missing fixture settings, accounts or period.");
    }
    const create = new CreateJournalEntryUseCase(deps);
    const requestDraft = (postingDate: string, idempotencyKey?: string, memo = "Service sale") =>
      create.execute(
        {
          postingDate,
          sourceType: "Invoice",
          sourceId: "synthetic-invoice",
          sourceRef: "VN-TEST-1",
          idempotencyKey,
          memo,
          lines: [
            {
              ledgerAccountId: debit.id,
              direction: "Debit",
              amountCents: 2_500_000_001,
              currency: "VND",
            },
            {
              ledgerAccountId: credit.id,
              direction: "Credit",
              amountCents: 2_500_000_001,
              currency: "VND",
            },
          ],
        },
        ctx
      );
    const draft = async (postingDate: string) => unwrap(await requestDraft(postingDate)).entry;

    return { tenantId, ctx, deps, draft, requestDraft, debit, period };
  }

  it("rolls back lines, sequence and posted state when the audit write fails", async () => {
    const { tenantId, deps, ctx, draft } = await fixture();
    const entry = await draft("2026-12-01");
    const post = new PostJournalEntryUseCase(deps);
    const auditFailure = vi
      .spyOn(deps.audit, "log")
      .mockRejectedValueOnce(new Error("Fixture audit unavailable"));

    await expect(post.execute({ entryId: entry.id }, ctx)).rejects.toThrow(
      "Fixture audit unavailable"
    );
    expect((await deps.entryRepo.findById(tenantId, entry.id))?.status).toBe("Draft");
    expect((await deps.settingsRepo.findByTenant(tenantId))?.nextEntryNumber).toBe(1);
    auditFailure.mockRestore();

    const retries = await Promise.all([
      post.execute({ entryId: entry.id }, ctx),
      post.execute({ entryId: entry.id }, ctx),
    ]);
    const results = retries.map((result) => unwrap(result).entry);
    expect(results.map((posted) => posted.entryNumber)).toEqual(["JE000001", "JE000001"]);
    expect((await deps.settingsRepo.findByTenant(tenantId))?.nextEntryNumber).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: { entityId: entry.id, action: "accounting.journal.posted" },
      })
    ).toBe(1);
    const wrongEntity = { ...ctx, metadata: { accountingLegalEntityId: randomUUID() } };
    expect(await post.execute({ entryId: entry.id }, wrongEntity)).toMatchObject({ ok: false });
  });

  it("reconciles close and post racing under the same ledger lock", async () => {
    const { tenantId, deps, ctx, draft, period } = await fixture();
    const entry = await draft("2026-12-01");
    const close = new ClosePeriodUseCase(deps);
    const reopen = new ReopenPeriodUseCase(deps);
    const post = new PostJournalEntryUseCase(deps);
    const reason = "Reconciled supporting records";
    const [closed, posted] = await Promise.all([
      close.execute({ periodId: period.id, confirmation: true, reason }, ctx),
      post.execute({ entryId: entry.id }, ctx),
    ]);

    expect(unwrap(closed).period.status).toBe("Closed");
    const stored = await deps.entryRepo.findById(tenantId, entry.id);
    expect(stored?.status).toBe(posted.ok ? "Posted" : "Draft");
    expect((await deps.settingsRepo.findByTenant(tenantId))?.nextEntryNumber).toBe(
      posted.ok ? 2 : 1
    );
    expect(stored?.getTotalDebits()).toBe(stored?.getTotalCredits());
    const closedAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: period.id, action: "accounting.period.closed" },
    });
    expect(closedAudit.actorUserId).toBe(ctx.userId);
    expect(JSON.parse(closedAudit.details ?? "{}")).toMatchObject({
      reason,
      changedAt: now.toISOString(),
    });

    const lateEntry = await draft("2026-12-01");
    expect(await post.execute({ entryId: lateEntry.id }, ctx)).toMatchObject({ ok: false });
    expect(
      unwrap(await reopen.execute({ periodId: period.id, confirmation: true, reason }, ctx)).period
        .status
    ).toBe("Open");
    const reopenedAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: period.id, action: "accounting.period.reopened" },
    });
    expect(reopenedAudit.actorUserId).toBe(ctx.userId);
    expect(JSON.parse(reopenedAudit.details ?? "{}")).toMatchObject({
      reason,
      changedAt: now.toISOString(),
    });
    expect(unwrap(await post.execute({ entryId: lateEntry.id }, ctx)).entry.status).toBe("Posted");
  });

  it("replays the recorded period decision without changing a later decision", async () => {
    const { ctx, deps, period } = await fixture();
    const close = new ClosePeriodUseCase(deps);
    const reopen = new ReopenPeriodUseCase(deps);
    const selection = { periodId: period.id, confirmation: true as const };
    const firstClose = {
      ...selection,
      reason: "Reconciled supporting records",
      idempotencyKey: randomUUID(),
    };
    const firstReopen = {
      ...selection,
      reason: "Correct supporting schedule",
      idempotencyKey: randomUUID(),
    };
    const secondClose = {
      ...selection,
      reason: "Completed updated reconciliation",
      idempotencyKey: randomUUID(),
    };

    expect(await close.execute(selection, ctx)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    const closed = unwrap(await close.execute(firstClose, ctx));
    expect(
      await close.execute({ ...secondClose, idempotencyKey: firstClose.idempotencyKey }, ctx)
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await close.execute(secondClose, ctx)).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    const opened = unwrap(await reopen.execute(firstReopen, ctx));
    expect(unwrap(await close.execute(firstClose, ctx))).toEqual(closed);
    expect((await deps.periodRepo.findById(ctx.tenantId, period.id))?.status).toBe("Open");
    expect(
      await reopen.execute({ ...firstReopen, idempotencyKey: randomUUID() }, ctx)
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    unwrap(await close.execute(secondClose, ctx));
    expect(unwrap(await reopen.execute(firstReopen, ctx))).toEqual(opened);
    expect((await deps.periodRepo.findById(ctx.tenantId, period.id))?.status).toBe("Closed");
    expect(
      await prisma.auditLog.count({
        where: { entityId: period.id, action: "accounting.period.closed" },
      })
    ).toBe(2);
    expect(
      await prisma.auditLog.count({
        where: { entityId: period.id, action: "accounting.period.reopened" },
      })
    ).toBe(1);
  });

  it("replays concurrent draft retries and numbers separate ledgers independently", async () => {
    const first = await fixture();
    const second = await fixture();
    const key = randomUUID();
    const date = "2026-12-01";
    const [initial, repeated] = await Promise.all([
      first.requestDraft(date, key),
      first.requestDraft(date, key),
    ]);
    const original = unwrap(initial).entry;
    expect(unwrap(repeated).entry.id).toBe(original.id);
    expect(await first.requestDraft(date, key, "Different transaction")).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    expect(await prisma.journalEntry.count({ where: { tenantId: first.tenantId } })).toBe(1);
    const other = unwrap(await second.requestDraft(date, key)).entry;
    expect(other.id).not.toBe(original.id);

    const post = new PostJournalEntryUseCase(first.deps);
    const posted = unwrap(await post.execute({ entryId: original.id }, first.ctx)).entry;
    const separatelyPosted = unwrap(await post.execute({ entryId: other.id }, second.ctx)).entry;
    expect(posted.entryNumber).toBe("JE000001");
    expect(separatelyPosted.entryNumber).toBe("JE000001");
  });

  it("retains the original month's source and balances after one later reversal", async () => {
    const { deps, ctx, draft, debit } = await fixture();
    const post = new PostJournalEntryUseCase(deps);
    const reverse = new ReverseJournalEntryUseCase(deps);
    const entry = await draft("2026-11-28");
    unwrap(await post.execute({ entryId: entry.id }, ctx));
    const input = {
      entryId: entry.id,
      reversalDate: "2026-12-01",
      reversalMemo: "Correct duplicate posting",
    };
    expect(await reverse.execute({ ...input, reversalDate: "2026-11-31" }, ctx)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    const results = await Promise.all([reverse.execute(input, ctx), reverse.execute(input, ctx)]);
    const [first, second] = results.map((result) => unwrap(result));
    expect(first.reversalEntry.id).toBe(second.reversalEntry.id);
    expect(first.originalEntry).toMatchObject({
      status: "Reversed",
      sourceId: "synthetic-invoice",
      sourceRef: "VN-TEST-1",
      reversedByEntryId: first.reversalEntry.id,
    });
    expect(first.reversalEntry.reversesEntryId).toBe(entry.id);
    expect(
      await prisma.auditLog.count({
        where: { entityId: entry.id, action: "accounting.journal.reversed" },
      })
    ).toBe(1);
    expect(
      await new UpdateJournalEntryUseCase(deps).execute(
        { entryId: entry.id, memo: "Invalid edit" },
        ctx
      )
    ).toMatchObject({ ok: false });
    expect(unwrap(await post.execute({ entryId: entry.id }, ctx)).entry.status).toBe("Reversed");

    const ledger = new GetGeneralLedgerUseCase(deps);
    const november = unwrap(
      await ledger.execute(
        { accountId: debit.id, fromDate: "2026-11-01", toDate: "2026-11-30" },
        ctx
      )
    ).generalLedger;
    const december = unwrap(
      await ledger.execute(
        { accountId: debit.id, fromDate: "2026-12-01", toDate: "2026-12-31" },
        ctx
      )
    ).generalLedger;
    expect(november.closingBalanceCents).toBe(2_500_000_001);
    expect(december.openingBalanceCents).toBe(2_500_000_001);
    expect(december.closingBalanceCents).toBe(0);
  });
});
