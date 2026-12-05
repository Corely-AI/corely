import {
  BaseUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  NotFoundError,
  type Result,
  type TimeService,
  type TransactionContext,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  err,
  ok,
  parseLocalDate,
  RequireTenant,
} from "@corely/kernel";
import { type CreateInvoiceInput, type CreateInvoiceOutput } from "@corely/contracts";
import { type InvoiceRepoPort } from "../../ports/invoice-repository.port";
import { InvoiceAggregate } from "../../../domain/invoice.aggregate";
import { toInvoiceDto } from "../shared/invoice-dto.mapper";
import type { InvoiceMcpDraftOptions } from "../shared/invoice-mcp-draft-options";
import { type CustomerQueryPort } from "../../ports/customer-query.port";
import { type PaymentMethodQueryPort } from "../../ports/payment-method-query.port";
import { type LegalEntityQueryPort } from "../../ports/legal-entity-query.port";
import { validateInvoiceCurrency, validateInvoiceLineAmounts } from "../../../domain/invoice-money";

type CreateInvoiceCommand = CreateInvoiceInput & {
  transaction?: TransactionContext;
  timeBillingMonth?: string;
  appointmentBillingId?: string;
};

type Deps = {
  logger: LoggerPort;
  invoiceRepo: InvoiceRepoPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  timeService: TimeService;
  customerQuery: CustomerQueryPort;
  legalEntityQuery: LegalEntityQueryPort;
  paymentMethodQuery: PaymentMethodQueryPort;
  accounting: { assertCorrectionAllowed(tenantId: string, invoiceId: string): Promise<void> };
};

@RequireTenant()
export class CreateInvoiceUseCase extends BaseUseCase<CreateInvoiceCommand, CreateInvoiceOutput> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  executeMcpDraft(input: CreateInvoiceInput, ctx: UseCaseContext, options: InvoiceMcpDraftOptions) {
    return this.handle(this.validate({ ...input, transaction: options.transaction }), ctx, options);
  }

  protected validate(input: CreateInvoiceCommand) {
    if (!input.customerPartyId) {
      throw new ValidationError("customerPartyId is required");
    }
    validateInvoiceCurrency(input.currency);
    if (
      input.currency === "VND" &&
      (input.appointmentBillingId ||
        input.timeBillingMonth ||
        (input.sourceType && input.sourceType !== "manual"))
    ) {
      throw new ValidationError("Enter VND invoice amounts manually for this workflow.");
    }
    if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
      throw new ValidationError("At least one line item is required");
    }
    validateInvoiceLineAmounts(
      input.lineItems,
      input.currency,
      input.timeBillingMonth ? "time_billing" : undefined
    );
    if (input.correctsInvoiceId && (input.sourceType || input.sourceId)) {
      throw new ValidationError("An invoice correction cannot specify a second source.");
    }
    return input;
  }

  protected async handle(
    input: CreateInvoiceCommand,
    ctx: UseCaseContext,
    options?: InvoiceMcpDraftOptions
  ): Promise<Result<CreateInvoiceOutput, UseCaseError>> {
    if (!ctx.workspaceId) {
      return err(new ValidationError("workspaceId missing from context"));
    }

    let inheritedServicePeriod: InvoiceAggregate["servicePeriod"] = null;
    if (input.correctsInvoiceId) {
      const original = await this.useCaseDeps.invoiceRepo.findById(
        ctx.workspaceId,
        input.correctsInvoiceId
      );
      if (!original) {
        return err(new NotFoundError("Original invoice not found"));
      }
      if (
        original.status !== "CANCELED" ||
        !original.number ||
        !original.issuedAt ||
        original.payments.length > 0
      ) {
        return err(new ValidationError("Only a canceled, unpaid issued invoice can be corrected."));
      }
      await this.useCaseDeps.accounting.assertCorrectionAllowed(ctx.tenantId, original.id);
      if (input.servicePeriod === undefined) {
        inheritedServicePeriod = original.servicePeriod;
      }
    }

    const customer = await this.useCaseDeps.customerQuery.getCustomerBillingSnapshot(
      ctx.tenantId,
      input.customerPartyId
    );
    if (!customer) {
      return err(new NotFoundError("Customer not found"));
    }

    // Fetch snapshots
    const issuerSnapshot = await this.useCaseDeps.legalEntityQuery.getIssuerSnapshot(
      ctx.tenantId,
      input.legalEntityId
    );

    const paymentSnapshot = await this.useCaseDeps.paymentMethodQuery.getPaymentMethodSnapshot(
      ctx.tenantId,
      input.paymentMethodId
    );

    const createdAt = this.useCaseDeps.clock.now();
    const invoiceDate =
      input.invoiceDate !== undefined && input.invoiceDate !== null
        ? parseLocalDate(input.invoiceDate)
        : await this.useCaseDeps.timeService.todayInTenant(ctx.tenantId);
    const dueDate =
      input.dueDate !== undefined && input.dueDate !== null ? parseLocalDate(input.dueDate) : null;
    const invoiceId = this.useCaseDeps.idGenerator.newId();
    const lines = input.lineItems.map((line) => ({
      id: this.useCaseDeps.idGenerator.newId(),
      description: line.description,
      qty: line.qty,
      unitPriceCents: line.unitPriceCents,
      ...(input.currency === "VND" && line.vietnamVatClassificationId
        ? { vietnamVatClassificationId: line.vietnamVatClassificationId }
        : {}),
    }));

    const aggregate = InvoiceAggregate.createDraft({
      id: invoiceId,
      tenantId: ctx.workspaceId,
      customerPartyId: input.customerPartyId,
      currency: input.currency,
      notes: input.notes,
      terms: input.terms,
      invoiceDate,
      servicePeriod: input.servicePeriod
        ? {
            startDate: parseLocalDate(input.servicePeriod.startDate),
            endDate: parseLocalDate(input.servicePeriod.endDate),
          }
        : inheritedServicePeriod,
      dueDate,
      lineItems: lines,
      createdAt,
      billToSnapshot: {
        name: customer.displayName,
        email: customer.email ?? null,
        vatId: customer.vatId ?? null,
        address: customer.billingAddress
          ? {
              line1: customer.billingAddress.line1,
              line2: customer.billingAddress.line2 ?? null,
              city: customer.billingAddress.city ?? null,
              postalCode: customer.billingAddress.postalCode ?? null,
              country: customer.billingAddress.country ?? null,
            }
          : undefined,
      },
      sourceType: input.appointmentBillingId
        ? "appointment"
        : input.timeBillingMonth
          ? "time_billing"
          : input.correctsInvoiceId
            ? "invoice_correction"
            : (input.sourceType ?? null),
      sourceId:
        input.appointmentBillingId ??
        input.timeBillingMonth ??
        input.correctsInvoiceId ??
        input.sourceId ??
        null,
      // New snapshots
      legalEntityId: input.legalEntityId ?? null,
      paymentMethodId: input.paymentMethodId ?? null,
      issuerSnapshot: issuerSnapshot ?? null,
      paymentSnapshot: paymentSnapshot ?? null,
    });

    const invoice = toInvoiceDto(aggregate);
    options?.verify?.(invoice);
    if (!options?.previewOnly) {
      await this.useCaseDeps.invoiceRepo.create(ctx.workspaceId, aggregate, input.transaction);
    }
    return ok({ invoice });
  }
}
