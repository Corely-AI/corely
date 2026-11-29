import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { PrismaExtKvAdapter, type PrismaAuditAdapter, type PrismaService } from "@corely/data";
import { TimeService, unwrap, type UseCaseContext } from "@corely/kernel";
import type { CreateInvoiceInput, InvoiceDto } from "@corely/contracts";
import type { CreateInvoiceUseCase } from "../application/use-cases/create-invoice/create-invoice.usecase";
import type { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";
import type { CancelInvoiceUseCase } from "../application/use-cases/cancel-invoice/cancel-invoice.usecase";
import type { UpdateInvoiceUseCase } from "../application/use-cases/update-invoice/update-invoice.usecase";
import type { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import { InvoiceTimeUseCase } from "../application/use-cases/invoice-time.usecase";
import { ExtInvoiceTimeRepositoryAdapter } from "../infrastructure/adapters/ext-invoice-time-repository.adapter";

type InvoiceTimeTestFixture = {
  draft: (input?: Partial<CreateInvoiceInput>) => Promise<InvoiceDto>;
  prisma: PrismaService;
  repo: PrismaInvoiceRepoAdapter;
  create: CreateInvoiceUseCase;
  finalize: FinalizeInvoiceUseCase;
  cancel: CancelInvoiceUseCase;
  update: UpdateInvoiceUseCase;
  audit: PrismaAuditAdapter;
  workspaceId: string;
  otherWorkspaceId: string;
  tenantId: string;
  customerPartyId: string;
  ctx: UseCaseContext;
};

export function registerInvoiceTimeLifecycleTests(fixture: () => InvoiceTimeTestFixture) {
  it("issues fractional quote quantities with the same rounded subtotal as the draft", async () => {
    const { draft, repo, workspaceId, finalize, ctx } = fixture();
    const sourceId = randomUUID();
    const invoice = await draft({
      sourceType: "quote",
      sourceId,
      lineItems: [{ description: "Consulting", qty: 1.005, unitPriceCents: 100 }],
    });
    const saved = await repo.findBySource(workspaceId, "quote", sourceId);
    expect(saved?.lineItems[0].qty).toBe(1.005);
    expect(saved?.totals.subtotalCents).toBe(101);
    const issued = unwrap(await finalize.execute({ invoiceId: invoice.id }, ctx)).invoice;
    expect(issued).toMatchObject({
      status: "ISSUED",
      lineItems: [{ qty: 1.005 }],
      totals: { subtotalCents: 101 },
      taxSnapshot: { subtotalAmountCents: 101 },
    });
    expect(await repo.findById(workspaceId, invoice.id)).toMatchObject({
      status: "ISSUED",
      number: issued.number,
      lineItems: [{ qty: 1.005 }],
    });
  });

  it("corrects timed work, claims monthly entries once, and releases only canceled drafts", async () => {
    const {
      prisma,
      repo,
      create,
      finalize,
      cancel,
      update,
      audit,
      workspaceId,
      otherWorkspaceId,
      tenantId,
      customerPartyId,
      ctx,
    } = fixture();
    let now = new Date("2026-11-27T23:30:00Z");
    const time = new InvoiceTimeUseCase({
      repository: new ExtInvoiceTimeRepositoryAdapter(prisma, new PrismaExtKvAdapter(prisma)),
      invoices: repo,
      createInvoice: create,
      customers: {
        getCustomerBillingSnapshot: async () => ({
          partyId: customerPartyId,
          displayName: "Studio North",
        }),
      },
      ids: { newId: randomUUID },
      time: new TimeService({ now: () => now }, { getTenantTimeZone: async () => "Europe/Berlin" }),
      audit,
    });
    const { projectId } = await time.command(
      {
        kind: "create-project",
        name: "Website redesign",
        customerPartyId,
        hourlyRateCents: 8000,
        currency: "EUR",
      },
      randomUUID(),
      ctx
    );
    const { projectId: secondProjectId } = await time.command(
      {
        kind: "create-project",
        name: "Brand guide",
        customerPartyId,
        hourlyRateCents: 1800,
        currency: "EUR",
      },
      randomUUID(),
      ctx
    );
    const startKey = randomUUID();
    const start = { kind: "start", projectId: projectId! } as const;
    await time.command(start, startKey, ctx);
    await time.command(start, startKey, ctx);
    await expect(time.command(start, randomUUID(), ctx)).rejects.toThrow("running timer");
    const active = (await time.get(undefined, ctx)).timer;
    expect(active).toMatchObject({ projectId, workDate: "2026-11-28" });
    expect((await time.get(undefined, { ...ctx, userId: "other-user" })).timer).toBeNull();
    expect((await time.get(undefined, { ...ctx, workspaceId: otherWorkspaceId })).projects).toEqual(
      []
    );
    now = new Date("2026-11-28T02:00:00Z");
    const stopKey = randomUUID();
    const stop = { kind: "stop", timerId: active!.id } as const;
    await time.command(stop, stopKey, ctx);
    await time.command(stop, stopKey, ctx);
    const original = await time.get("2026-11", ctx);
    expect(original.entries).toHaveLength(1);
    expect(original.entries[0].durationSeconds).toBe(9000);
    expect(original.lastProjectId).toBe(projectId);
    expect((await time.get("2026-10", ctx)).previews).toEqual([]);

    const draftCommand = {
      kind: "create-draft",
      month: "2026-11",
      customerPartyId,
      currency: "EUR",
      version: original.previews[0].version,
    } as const;
    const { id: entryId, revision } = original.entries[0];
    await time.command(
      {
        kind: "edit-entry",
        entryId,
        revision,
        month: "2026-11",
        projectId: projectId!,
        description: "Homepage concepts",
        durationSeconds: 8100,
      },
      randomUUID(),
      ctx
    );
    const manualEntry = {
      kind: "add-entry",
      projectId: secondProjectId!,
      workDate: "2026-11-27",
      durationSeconds: 7,
      description: "Style guide",
    } as const;
    const manualEntryKey = randomUUID();
    await time.command(manualEntry, manualEntryKey, ctx);
    await time.command(manualEntry, manualEntryKey, ctx);
    await expect(time.command(draftCommand, randomUUID(), ctx)).rejects.toThrow(
      "unbilled time changed"
    );
    const {
      previews: [preview],
    } = await time.get("2026-11", ctx);
    expect(preview).toMatchObject({
      subtotalCents: 18004,
      lines: [
        { name: "Brand guide", durationSeconds: 7, subtotalCents: 4 },
        { name: "Website redesign", durationSeconds: 8100, subtotalCents: 18000 },
      ],
    });

    const confirmed = { ...draftCommand, version: preview.version };
    const failedAudit = vi
      .spyOn(audit, "log")
      .mockRejectedValueOnce(new Error("test audit failure"));
    try {
      await expect(time.command(confirmed, randomUUID(), ctx)).rejects.toThrow(
        "test audit failure"
      );
      expect(
        await prisma.invoice.count({ where: { tenantId: workspaceId, sourceType: "time_billing" } })
      ).toBe(0);
      expect((await time.get("2026-11", ctx)).previews[0].version).toBe(preview.version);
    } finally {
      failedAudit.mockRestore();
    }
    const requests = await Promise.allSettled([
      time.command(confirmed, "first-draft", ctx),
      time.command(confirmed, "second-draft", ctx),
    ]);
    expect(requests.filter((request) => request.status === "fulfilled")).toHaveLength(1);
    const winner = requests[0].status === "fulfilled" ? "first-draft" : "second-draft";
    const { invoiceId } = await time.command(confirmed, winner, ctx);
    expect((await time.get("2026-11", ctx)).previews).toEqual([]);
    expect(await repo.findById(workspaceId, invoiceId!)).toMatchObject({
      status: "DRAFT",
      sourceType: "time_billing",
      sourceId: "2026-11",
      totals: { subtotalCents: 18004 },
      lineItems: expect.arrayContaining([
        {
          qty: 2.25,
          unitPriceCents: 8000,
          id: expect.any(String),
          description: expect.stringContaining("Website redesign"),
        },
      ]),
    });
    for (const change of [
      { headerPatch: { customerPartyId: "other-customer" } },
      { headerPatch: { currency: "USD" } },
      { lineItems: [{ description: "Unrelated service", qty: 1, unitPriceCents: 1 }] },
    ]) {
      expect(await update.execute({ invoiceId: invoiceId!, ...change }, ctx)).toMatchObject({
        error: { code: "CONFLICT" },
      });
    }
    expect(
      unwrap(await update.execute({ invoiceId: invoiceId!, headerPatch: { notes: "Review" } }, ctx))
        .invoice
    ).toMatchObject({ notes: "Review", totals: { subtotalCents: 18004 } });
    unwrap(await cancel.execute({ invoiceId: invoiceId! }, ctx));
    const released = (await time.get("2026-11", ctx)).previews[0];
    expect(released.subtotalCents).toBe(18004);
    const next = await time.command(
      { ...draftCommand, version: released.version },
      randomUUID(),
      ctx
    );
    const profile = await prisma.taxProfile.findFirstOrThrow({ where: { tenantId } });
    await prisma.taxProfile.update({ where: { id: profile.id }, data: { tenantId: workspaceId } });
    const result = await finalize
      .execute({ invoiceId: next.invoiceId! }, ctx)
      .finally(() => prisma.taxProfile.update({ where: { id: profile.id }, data: { tenantId } }));
    const issued = unwrap(result).invoice;
    expect(issued).toMatchObject({
      status: "ISSUED",
      totals: { subtotalCents: 18004 },
      taxSnapshot: { subtotalAmountCents: 18004 },
    });
    expect(await repo.findById(workspaceId, issued.id)).toMatchObject({
      totals: { subtotalCents: 18004 },
    });
    unwrap(await cancel.execute({ invoiceId: issued.id }, ctx));
    expect((await time.get("2026-11", ctx)).previews).toEqual([]);
  });
}
