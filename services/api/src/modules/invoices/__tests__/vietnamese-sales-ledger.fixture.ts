import { randomUUID } from "node:crypto";
import {
  VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
  VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
  VIETNAMESE_VAT_RULE_VERSION,
  type CreateInvoiceInput,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaIdempotencyAdapter,
  type PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, TimeService, unwrap } from "@corely/kernel";
import { ClosePeriodUseCase } from "../../accounting/application/use-cases/close-period.usecase";
import { CogsPostingService } from "../../accounting/application/services/cogs-posting.service";
import { CreateJournalEntryUseCase } from "../../accounting/application/use-cases/create-journal-entry.usecase";
import { GetSetupStatusUseCase } from "../../accounting/application/use-cases/get-setup-status.usecase";
import { PostJournalEntryUseCase } from "../../accounting/application/use-cases/post-journal-entry.usecase";
import { ReverseJournalEntryUseCase } from "../../accounting/application/use-cases/reverse-journal-entry.usecase";
import { SetupAccountingUseCase } from "../../accounting/application/use-cases/setup-accounting.usecase";
import { PrismaAccountingLedgerTransaction } from "../../accounting/infrastructure/adapters/prisma-accounting-ledger-transaction";
import { PrismaAccountingSetupRepository } from "../../accounting/infrastructure/adapters/prisma-accounting-setup-repository.adapter";
import {
  PrismaAccountingPeriodRepository,
  PrismaAccountingSettingsRepository,
  PrismaJournalEntryRepository,
  PrismaLedgerAccountRepository,
} from "../../accounting/infrastructure/adapters/prisma-accounting-repository.adapter";
import { AccountingLedgerQueries } from "../../accounting/public";
import { PrismaCatalogRepositoryAdapter } from "../../catalog/infrastructure/adapters/prisma-catalog-repository.adapter";
import { PrismaInventoryLotRepository } from "../../inventory/infrastructure/adapters/prisma-inventory-lot-repository.adapter";
import { VietnameseVatPilotPack } from "../../tax/application/services/jurisdictions/vietnamese-vat-pilot.pack";
import { VietnameseVatProfilesService } from "../../tax/application/services/vietnamese-vat-profiles.service";
import { DEPackV1Adapter } from "../../tax/infrastructure/packs/de/v1/de-pack-v1.adapter";
import { TaxEngineService } from "../../tax/application/services/tax-engine.service";
import { InMemoryJurisdictionPackRegistry } from "../../tax/domain/ports/jurisdiction-pack-registry.port";
import { PrismaTaxProfileRepoAdapter } from "../../tax/infrastructure/prisma/prisma-tax-profile-repo.adapter";
import { PrismaTaxCodeRepoAdapter } from "../../tax/infrastructure/prisma/prisma-tax-code-repo.adapter";
import { PrismaTaxRateRepoAdapter } from "../../tax/infrastructure/prisma/prisma-tax-rate-repo.adapter";
import { PrismaVietnameseVatProfileAdapter } from "../../tax/infrastructure/prisma/prisma-vietnamese-vat-profile.adapter";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { CreateInvoiceUseCase } from "../application/use-cases/create-invoice/create-invoice.usecase";
import { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";
import { GetInvoiceByIdUseCase } from "../application/use-cases/get-invoice-by-id/get-invoice-by-id.usecase";
import { RecordPaymentUseCase } from "../application/use-cases/record-payment/record-payment.usecase";
import { InvoiceAccountingAdapter } from "../infrastructure/adapters/invoice-accounting.adapter";
import { InvoiceSalesLedgerAdapter } from "../infrastructure/adapters/invoice-sales-ledger.adapter";
import { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import { PrismaVietnameseEInvoiceRecordsAdapter } from "../infrastructure/adapters/prisma-vietnamese-einvoice-records.adapter";
import { invoiceCancellationProvider } from "../invoice-cancellation.provider";
import { FakeCustomerQueryPort } from "../testkit/fakes/fake-customer-query";
import { FakeInvoiceNumbering } from "../testkit/fakes/fake-numbering";
import { FakePaymentMethodQuery } from "../testkit/fakes/fake-payment-method-query";

export async function vietnameseSalesLedgerFixture(
  prisma: PrismaService,
  tenantIds: string[],
  workspaceIds: string[],
  setup = true,
  accountingEnabled = true,
  issuerCountry: "VN" | "DE" = "VN"
) {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const legalEntityId = randomUUID();
  const customerPartyId = randomUUID();
  tenantIds.push(tenantId);
  workspaceIds.push(workspaceId);
  await prisma.tenant.create({
    data: { id: tenantId, slug: tenantId, name: "Synthetic company" },
  });
  const workspaces = new PrismaWorkspaceRepository(prisma);
  await workspaces.createLegalEntity({
    tenantId,
    id: legalEntityId,
    kind: "COMPANY",
    countryCode: issuerCountry,
    currency: issuerCountry === "VN" ? "VND" : "EUR",
    legalName: "Synthetic company",
  });
  await workspaces.createWorkspace({
    tenantId,
    id: workspaceId,
    legalEntityId,
    name: "Synthetic workspace",
  });
  await prisma.party.create({
    data: { id: customerPartyId, tenantId, displayName: "Synthetic buyer" },
  });

  const ctx = { tenantId, workspaceId, userId: "fixture-issuer" };
  const accountingCtx = { ...ctx, metadata: { accountingLegalEntityId: legalEntityId } };
  const clock = new FixedClock(new Date("2026-12-04T12:00:00Z"));
  const unitOfWork = new PrismaUnitOfWork(prisma);
  const audit = new PrismaAuditAdapter(prisma);
  const logger = new NoopLogger();
  const idGenerator = { newId: randomUUID };
  const settingsRepo = new PrismaAccountingSettingsRepository(prisma);
  const accountRepo = new PrismaLedgerAccountRepository(prisma);
  const periodRepo = new PrismaAccountingPeriodRepository(prisma);
  const entryRepo = new PrismaJournalEntryRepository(prisma);
  const ledgerDeps = {
    logger,
    clock,
    audit,
    idGenerator,
    settingsRepo,
    accountRepo,
    periodRepo,
    entryRepo,
    commands: new PrismaIdempotencyAdapter(prisma),
    ledgerTransaction: new PrismaAccountingLedgerTransaction(prisma, unitOfWork),
  };
  if (setup) {
    unwrap(
      await new SetupAccountingUseCase({
        ...ledgerDeps,
        uow: unitOfWork,
        setupRepo: new PrismaAccountingSetupRepository(prisma),
      }).execute(
        {
          baseCurrency: issuerCountry === "VN" ? "VND" : "EUR",
          fiscalYearStartMonthDay: "01-01",
          periodLockingEnabled: true,
          entryNumberPrefix: "JE",
          template: "minimal",
          ...(issuerCountry === "VN" && {
            vietnamesePilot: {
              legalEntityId,
              fiscalYear: VIETNAMESE_ACCOUNTING_FISCAL_YEAR,
              profileVersion: VIETNAMESE_ACCOUNTING_PROFILE_VERSION,
              accountantConfirmed: true,
            },
          }),
        },
        accountingCtx
      )
    );
  }

  const accounting = {
    getSetupStatus: new GetSetupStatusUseCase(ledgerDeps),
    createJournalEntry: new CreateJournalEntryUseCase(ledgerDeps),
    postJournalEntry: new PostJournalEntryUseCase(ledgerDeps),
    reverseJournalEntry: new ReverseJournalEntryUseCase(ledgerDeps),
  };
  const ledger = new AccountingLedgerQueries(entryRepo, accountRepo, periodRepo, settingsRepo);
  const salesLedger = new InvoiceSalesLedgerAdapter(accounting, ledger, workspaces, {
    isAppEnabled: async () => accountingEnabled,
  });
  const accountingAdapter = new InvoiceAccountingAdapter(
    accounting,
    new CogsPostingService(
      logger,
      accounting.createJournalEntry,
      accountRepo,
      entryRepo,
      settingsRepo,
      workspaces
    ),
    new PrismaCatalogRepositoryAdapter(prisma),
    new PrismaInventoryLotRepository(prisma, new PrismaExtKvAdapter(prisma)),
    salesLedger
  );
  const customerQuery = new FakeCustomerQueryPort();
  customerQuery.setSnapshot(tenantId, {
    partyId: customerPartyId,
    displayName: "Synthetic buyer",
    billingAddress: { line1: "Fixture", country: issuerCountry },
  });
  const paymentMethodQuery = new FakePaymentMethodQuery();
  const registry = new InMemoryJurisdictionPackRegistry();
  registry.register(new VietnameseVatPilotPack());
  registry.register(
    new DEPackV1Adapter(new PrismaTaxCodeRepoAdapter(prisma), new PrismaTaxRateRepoAdapter(prisma))
  );
  const taxProfiles = new PrismaTaxProfileRepoAdapter(prisma);
  if (issuerCountry === "DE") {
    await taxProfiles.upsert({
      tenantId,
      country: "DE",
      regime: "SMALL_BUSINESS",
      vatEnabled: false,
      vatId: null,
      currency: "EUR",
      filingFrequency: "YEARLY",
      vatAccountingMethod: "IST",
      vatExemptionParagraph: "�19 UStG",
      euB2BSales: false,
      hasEmployees: false,
      usesTaxAdvisor: false,
      effectiveFrom: new Date("2026-01-01"),
      effectiveTo: null,
    });
  }
  const vatProfiles = new PrismaVietnameseVatProfileAdapter(prisma);
  const vatReader = new VietnameseVatProfilesService(
    workspaces,
    vatProfiles,
    accounting,
    unitOfWork,
    audit,
    clock,
    ledgerDeps.commands
  );
  if (issuerCountry === "VN") {
    // Store reviewed evidence independently so the no-ledger case exercises the real VAT reader.
    await unitOfWork.withinTransaction((tx) =>
      vatProfiles.create(
        workspaceId,
        {
          legalEntityId,
          method: "DEDUCTION",
          ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
          reviewedBy: ctx.userId,
          reviewedAt: "2026-11-01T04:00:00.000Z",
          classifications: [
            {
              id: "domestic-service",
              label: "Approved domestic service",
              treatment: "STANDARD",
              legalBasis: "Synthetic review",
            },
          ],
        },
        tx
      )
    );
  }
  const taxEngine = new TaxEngineService(taxProfiles, registry, vatReader);
  const invoiceRepo = new PrismaInvoiceRepoAdapter(prisma);
  const invoiceDeps = { invoiceRepo, logger, clock, idGenerator, unitOfWork, audit };
  const create = new CreateInvoiceUseCase({
    ...invoiceDeps,
    customerQuery,
    paymentMethodQuery,
    accounting: accountingAdapter,
    legalEntityQuery: {
      getIssuerSnapshot: async () => ({
        name: "Synthetic company",
        address: { country: issuerCountry },
      }),
    },
    timeService: new TimeService(clock, { getTenantTimeZone: async () => "Asia/Ho_Chi_Minh" }),
  });
  const finalize = new FinalizeInvoiceUseCase({
    ...invoiceDeps,
    customerQuery,
    paymentMethodQuery,
    taxEngine,
    accounting: accountingAdapter,
    numbering: new FakeInvoiceNumbering(),
  });
  const payment = new RecordPaymentUseCase({ ...invoiceDeps, salesLedger });
  const eInvoices = new PrismaVietnameseEInvoiceRecordsAdapter(
    prisma,
    new PrismaExtKvAdapter(prisma)
  );
  const cancel = await invoiceCancellationProvider.useFactory(
    invoiceRepo,
    clock,
    unitOfWork,
    audit,
    accountingAdapter,
    eInvoices,
    salesLedger
  );
  const detail = new GetInvoiceByIdUseCase({ ...invoiceDeps, salesLedger });
  const close = new ClosePeriodUseCase(ledgerDeps);
  const draft = async (input: Partial<CreateInvoiceInput> = {}) => {
    const invoiceDate = input.invoiceDate ?? "2026-11-28";
    return unwrap(
      await create.execute(
        {
          customerPartyId,
          legalEntityId,
          currency: "VND",
          invoiceDate,
          servicePeriod: { startDate: invoiceDate, endDate: invoiceDate },
          lineItems: [
            {
              description: "Consulting service",
              qty: 1,
              unitPriceCents: 2_500_000_001,
              vietnamVatClassificationId: "domestic-service",
            },
          ],
          ...input,
        },
        ctx
      )
    ).invoice;
  };
  const issue = async (invoiceId: string) =>
    unwrap(await finalize.execute({ invoiceId }, ctx)).invoice;
  const closePeriod = async (date: string) => {
    const period = await periodRepo.findPeriodContainingDate(tenantId, date);
    if (!period) {
      throw new Error("Missing period.");
    }
    unwrap(
      await close.execute(
        { periodId: period.id, reason: "Synthetic month-end review" },
        accountingCtx
      )
    );
  };
  const entries = () =>
    prisma.journalEntry.findMany({
      where: { tenantId },
      include: { lines: { include: { ledgerAccount: true } } },
      orderBy: { entryNumber: "asc" },
    });
  return {
    ctx,
    accountingCtx,
    accounting,
    accountingAdapter,
    unitOfWork,
    detail,
    payment,
    cancel,
    eInvoices,
    legalEntityId,
    draft,
    finalize,
    issue,
    invoiceRepo,
    closePeriod,
    entries,
    audit,
    settingsRepo,
    customerPartyId,
  };
}

export function createLegacyStockLot(prisma: PrismaService, tenantId: string) {
  return prisma.inventoryLot.create({
    data: {
      tenantId,
      productId: randomUUID(),
      lotNumber: "ZERO-COST-LEGACY-FIXTURE",
      receivedDate: new Date("2026-11-01"),
      qtyReceived: 5,
      qtyOnHand: 5,
      unitCostCents: 0,
    },
  });
}
