import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  VIETNAMESE_VAT_RULE_VERSION,
  type CreateInvoiceInput,
  type InvoiceDto,
  type VietnameseVatProfile,
} from "@corely/contracts";
import { PrismaAuditAdapter, PrismaUnitOfWork, type PrismaService } from "@corely/data";
import { FixedClock, NoopLogger, unwrap, type UseCaseContext } from "@corely/kernel";
import { InMemoryJurisdictionPackRegistry } from "../../tax/domain/ports/jurisdiction-pack-registry.port";
import { TaxEngineService } from "../../tax/application/services/tax-engine.service";
import { VietnameseVatPilotPack } from "../../tax/application/services/jurisdictions/vietnamese-vat-pilot.pack";
import { PrismaTaxProfileRepoAdapter } from "../../tax/infrastructure/prisma/prisma-tax-profile-repo.adapter";
import { PrismaVietnameseVatProfileAdapter } from "../../tax/infrastructure/prisma/prisma-vietnamese-vat-profile.adapter";
import { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";
import type { CancelInvoiceUseCase } from "../application/use-cases/cancel-invoice/cancel-invoice.usecase";
import type { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import type { FakeInvoiceNumbering } from "../testkit/fakes/fake-numbering";
import { FakeCustomerQueryPort } from "../testkit/fakes/fake-customer-query";
import { FakePaymentMethodQuery } from "../testkit/fakes/fake-payment-method-query";

type Fixture = {
  ctx: UseCaseContext & { tenantId: string; workspaceId: string; userId: string };
  customerPartyId: string;
  draft(input: Partial<CreateInvoiceInput>): Promise<InvoiceDto>;
  prisma: PrismaService;
  repo: PrismaInvoiceRepoAdapter;
  numbering: FakeInvoiceNumbering;
  cancel: CancelInvoiceUseCase;
};

export function registerInvoiceVietnameseVatTests(getFixture: () => Fixture): void {
  it("locks a reviewed Vietnamese VAT snapshot on issue and linked correction", async () => {
    const { ctx, customerPartyId, draft, prisma, repo, numbering, cancel } = getFixture();
    const clock = new FixedClock(new Date("2026-11-28T12:00:00Z"));
    const legalEntity = await prisma.legalEntity.create({
      data: {
        id: randomUUID(),
        tenantId: ctx.tenantId,
        legalName: "Synthetic Vietnamese service company",
        kind: "COMPANY",
        countryCode: "VN",
        currency: "VND",
      },
    });
    const unitOfWork = new PrismaUnitOfWork(prisma);
    const profiles = new PrismaVietnameseVatProfileAdapter(prisma);
    const reviewedProfile: VietnameseVatProfile = {
      legalEntityId: legalEntity.id,
      method: "DEDUCTION",
      ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
      reviewedBy: ctx.userId,
      reviewedAt: clock.now().toISOString(),
      classifications: [
        {
          id: "reviewed-service",
          label: "Synthetic service reviewed for reduction",
          treatment: "TEMPORARY_REDUCED",
          legalBasis: "NQ 204/2025/QH15; fixture",
        },
      ],
    };
    try {
      await unitOfWork.withinTransaction((tx) =>
        profiles.create(ctx.workspaceId, reviewedProfile, tx)
      );
      const registry = new InMemoryJurisdictionPackRegistry();
      registry.register(new VietnameseVatPilotPack());
      const taxEngine = new TaxEngineService(new PrismaTaxProfileRepoAdapter(prisma), registry, {
        getProfile: async (tenantId, workspaceId, at) => {
          expect({ tenantId, workspaceId }).toEqual({
            tenantId: ctx.tenantId,
            workspaceId: ctx.workspaceId,
          });
          return profiles.getActive(workspaceId, at);
        },
      });
      const customers = new FakeCustomerQueryPort();
      customers.setSnapshot(ctx.tenantId, {
        partyId: customerPartyId,
        displayName: "Vietnamese fixture customer",
        billingAddress: { country: "VN", line1: "Synthetic address" },
      });
      const finalize = new FinalizeInvoiceUseCase({
        logger: new NoopLogger(),
        invoiceRepo: repo,
        numbering,
        clock,
        customerQuery: customers,
        paymentMethodQuery: new FakePaymentMethodQuery(),
        taxEngine,
        audit: new PrismaAuditAdapter(prisma),
        unitOfWork,
      });

      async function createVietnameseDraft(amount: number, correctsInvoiceId?: string) {
        const created = await draft({
          currency: "VND",
          legalEntityId: legalEntity.id,
          correctsInvoiceId,
          invoiceDate: "2026-11-28",
          servicePeriod: { startDate: "2026-11-28", endDate: "2026-11-28" },
          lineItems: [
            {
              description: "Service",
              qty: 1,
              unitPriceCents: amount,
              vietnamVatClassificationId: "reviewed-service",
            },
          ],
        });
        expect(created.lineItems[0].vietnamVatClassificationId).toBe("reviewed-service");
        const saved = await repo.findById(ctx.workspaceId, created.id);
        expect(saved).toBeTruthy();
        if (!saved) {
          throw new Error("Missing draft invoice for fixture.");
        }
        saved.updateSnapshots(
          {
            issuerSnapshot: {
              name: legalEntity.legalName,
              address: { country: "VN", line1: "Synthetic office" },
            },
          },
          clock.now()
        );
        await repo.save(ctx.workspaceId, saved, { expectedRevision: saved.revision });
        return created;
      }

      const original = await createVietnameseDraft(1_000_007);
      const issued = unwrap(await finalize.execute({ invoiceId: original.id }, ctx)).invoice;
      expect(issued.taxSnapshot).toMatchObject({
        vietnamVat: { ruleVersion: VIETNAMESE_VAT_RULE_VERSION, taxDate: "2026-11-28" },
        subtotalAmountCents: 1_000_007,
        taxTotalAmountCents: 80_001,
        totalAmountCents: 1_080_008,
      });

      await expect(
        unitOfWork.withinTransaction((tx) =>
          profiles.create(
            ctx.workspaceId,
            { ...reviewedProfile, reviewedBy: "another-reviewer" },
            tx
          )
        )
      ).rejects.toThrow("A tax profile already exists");

      unwrap(await cancel.execute({ invoiceId: original.id, reason: "Synthetic correction" }, ctx));
      const correction = await createVietnameseDraft(500_000, original.id);
      const corrected = unwrap(await finalize.execute({ invoiceId: correction.id }, ctx)).invoice;
      expect(corrected).toMatchObject({
        sourceType: "invoice_correction",
        sourceId: original.id,
        totals: { taxCents: 40_000, totalCents: 540_000 },
      });
      expect((await repo.findById(ctx.workspaceId, original.id))?.taxSnapshot).toEqual(
        issued.taxSnapshot
      );
    } finally {
      await prisma.taxProfile.deleteMany({ where: { tenantId: ctx.workspaceId, country: "VN" } });
    }
  });
}
