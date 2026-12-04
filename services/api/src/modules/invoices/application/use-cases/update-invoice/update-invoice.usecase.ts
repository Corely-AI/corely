import {
  BaseUseCase,
  type ClockPort,
  ConflictError,
  type IdGeneratorPort,
  type LoggerPort,
  NotFoundError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  err,
  ok,
  parseLocalDate,
  RequireTenant,
} from "@corely/kernel";
import { type UpdateInvoiceInput, type UpdateInvoiceOutput } from "@corely/contracts";
import { type InvoiceRepoPort } from "../../ports/invoice-repository.port";
import { toInvoiceDto } from "../shared/invoice-dto.mapper";
import type { InvoiceMcpDraftOptions } from "../shared/invoice-mcp-draft-options";
import { type CustomerQueryPort } from "../../ports/customer-query.port";
import { type PaymentMethodQueryPort } from "../../ports/payment-method-query.port";
import { type LegalEntityQueryPort } from "../../ports/legal-entity-query.port";
import { validateInvoiceCurrency, validateInvoiceLineAmounts } from "../../../domain/invoice-money";

type Deps = {
  logger: LoggerPort;
  invoiceRepo: InvoiceRepoPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  customerQuery: CustomerQueryPort;
  legalEntityQuery: LegalEntityQueryPort;
  paymentMethodQuery: PaymentMethodQueryPort;
};

@RequireTenant()
export class UpdateInvoiceUseCase extends BaseUseCase<UpdateInvoiceInput, UpdateInvoiceOutput> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  executeMcpDraft(
    input: UpdateInvoiceInput,
    ctx: UseCaseContext,
    options: InvoiceMcpDraftOptions & { revision: number }
  ) {
    return this.handle(this.validate(input), ctx, options);
  }

  protected validate(input: UpdateInvoiceInput): UpdateInvoiceInput {
    if (!input.invoiceId) {
      throw new ValidationError("invoiceId is required");
    }
    if (
      (!input.headerPatch || Object.keys(input.headerPatch).length === 0) &&
      (!input.lineItems || input.lineItems.length === 0)
    ) {
      throw new ValidationError("Nothing to update");
    }
    if (input.headerPatch?.currency !== undefined) {
      validateInvoiceCurrency(input.headerPatch.currency);
    }
    return input;
  }

  protected async handle(
    input: UpdateInvoiceInput,
    ctx: UseCaseContext,
    options?: InvoiceMcpDraftOptions & { revision: number }
  ): Promise<Result<UpdateInvoiceOutput, UseCaseError>> {
    if (!ctx.workspaceId) {
      return err(new ValidationError("workspaceId missing from context"));
    }

    const invoice = await this.useCaseDeps.invoiceRepo.findById(
      ctx.workspaceId,
      input.invoiceId,
      ...(options?.transaction ? [options.transaction] : [])
    );
    if (!invoice) {
      return err(new NotFoundError("Invoice not found"));
    }
    if (options && (invoice.status !== "DRAFT" || invoice.revision !== options.revision)) {
      return err(new ConflictError("Invoice draft changed since approval."));
    }
    const isSourceDraft =
      invoice.status === "DRAFT" &&
      (invoice.sourceType === "time_billing" || invoice.sourceType === "appointment");
    if (isSourceDraft) {
      const { customerPartyId, currency } = input.headerPatch ?? {};
      const changesCustomer =
        customerPartyId !== undefined && customerPartyId !== invoice.customerPartyId;
      const changesCurrency = currency !== undefined && currency !== invoice.currency;
      const changesLines =
        input.lineItems &&
        (input.lineItems.length !== invoice.lineItems.length ||
          input.lineItems.some((line, index) => {
            const original = invoice.lineItems[index];
            return (
              (line.id !== undefined && line.id !== original.id) ||
              line.description !== original.description ||
              line.qty !== original.qty ||
              line.unitPriceCents !== original.unitPriceCents
            );
          }));
      if (changesCustomer || changesCurrency || changesLines) {
        return err(
          new ConflictError(
            invoice.sourceType === "appointment"
              ? "The customer, currency, and line are linked to the appointment. Cancel this draft to review its source again."
              : "The customer, currency, and lines are linked to billed time. Cancel this draft to edit its time entries."
          )
        );
      }
    }
    const expectedRevision = invoice.revision;

    let draftCustomerSnapshot: {
      name: string;
      email?: string | null;
      vatId?: string | null;
      address?: {
        line1: string;
        line2?: string | null;
        city?: string | null;
        postalCode?: string | null;
        country?: string | null;
      };
    } | null = null;

    if (!isSourceDraft && input.headerPatch?.customerPartyId !== undefined) {
      if (invoice.status !== "DRAFT") {
        return err(new ConflictError("Cannot change customer after finalize"));
      }
      const customer = await this.useCaseDeps.customerQuery.getCustomerBillingSnapshot(
        ctx.tenantId,
        input.headerPatch.customerPartyId
      );
      if (!customer) {
        return err(new NotFoundError("Customer not found"));
      }
      draftCustomerSnapshot = {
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
      };
    }

    let issuerSnapshot: any = undefined;
    let paymentSnapshot: any = undefined;

    // Handle Config Updates (Legal Entity & Payment Method)
    if (
      input.headerPatch?.legalEntityId !== undefined ||
      input.headerPatch?.paymentMethodId !== undefined
    ) {
      if (invoice.status !== "DRAFT") {
        return err(new ConflictError("Cannot change invoice settings after finalize"));
      }

      if (input.headerPatch.legalEntityId !== undefined) {
        issuerSnapshot = await this.useCaseDeps.legalEntityQuery.getIssuerSnapshot(
          ctx.tenantId,
          input.headerPatch.legalEntityId
        );
      }

      if (input.headerPatch.paymentMethodId !== undefined) {
        paymentSnapshot = await this.useCaseDeps.paymentMethodQuery.getPaymentMethodSnapshot(
          ctx.tenantId,
          input.headerPatch.paymentMethodId
        );
      }
    }

    try {
      const currency = input.headerPatch?.currency ?? invoice.currency;
      const changesCurrency = currency !== invoice.currency;
      if (
        changesCurrency &&
        (currency === "VND" || invoice.currency === "VND") &&
        !input.lineItems?.length
      ) {
        return err(new ValidationError("Enter line prices again when switching to or from VND."));
      }
      if (
        changesCurrency &&
        currency === "VND" &&
        invoice.sourceType &&
        invoice.sourceType !== "manual" &&
        invoice.sourceType !== "invoice_correction"
      ) {
        return err(new ValidationError("Enter VND invoice amounts manually for this workflow."));
      }
      if (changesCurrency || input.lineItems) {
        validateInvoiceLineAmounts(
          input.lineItems ?? invoice.lineItems,
          currency,
          invoice.sourceType
        );
      }

      const now = this.useCaseDeps.clock.now();

      if (input.headerPatch) {
        invoice.updateHeader(
          {
            customerPartyId: isSourceDraft ? undefined : input.headerPatch.customerPartyId,
            currency: isSourceDraft ? undefined : input.headerPatch.currency,
            notes: input.headerPatch.notes,
            terms: input.headerPatch.terms,
          },
          now
        );

        const { invoiceDate, servicePeriod, dueDate } = input.headerPatch;
        if (invoiceDate !== undefined || servicePeriod !== undefined || dueDate !== undefined) {
          invoice.updateDates(
            {
              invoiceDate: invoiceDate === undefined ? undefined : parseLocalDate(invoiceDate),
              servicePeriod: servicePeriod
                ? {
                    startDate: parseLocalDate(servicePeriod.startDate),
                    endDate: parseLocalDate(servicePeriod.endDate),
                  }
                : servicePeriod === null
                  ? null
                  : undefined,
              dueDate: dueDate === undefined ? undefined : parseLocalDate(dueDate),
            },
            now
          );
        }

        // Update Snapshots
        if (
          input.headerPatch.legalEntityId !== undefined ||
          input.headerPatch.paymentMethodId !== undefined
        ) {
          invoice.updateSnapshots(
            {
              legalEntityId: input.headerPatch.legalEntityId,
              paymentMethodId: input.headerPatch.paymentMethodId,
              issuerSnapshot,
              paymentSnapshot,
            },
            now
          );
        }
      }

      if (draftCustomerSnapshot) {
        invoice.setBillToSnapshot(draftCustomerSnapshot);
      }

      if (input.lineItems && !isSourceDraft) {
        const newLines = input.lineItems.map((line) => ({
          id: line.id ?? this.useCaseDeps.idGenerator.newId(),
          description: line.description,
          qty: line.qty,
          unitPriceCents: line.unitPriceCents,
          ...(currency === "VND" && line.vietnamVatClassificationId
            ? { vietnamVatClassificationId: line.vietnamVatClassificationId }
            : {}),
        }));
        invoice.replaceLineItems(newLines, now);
      }
    } catch (error) {
      if (error instanceof ValidationError || error instanceof ConflictError) {
        return err(error);
      }
      return err(new ConflictError((error as Error).message));
    }

    const dto = toInvoiceDto(invoice);
    options?.verify?.(dto);
    if (!options?.previewOnly) {
      await this.useCaseDeps.invoiceRepo.save(ctx.workspaceId, invoice, {
        expectedRevision,
        ...(options?.transaction && { tx: options.transaction }),
      });
    }

    return ok({ invoice: dto });
  }
}
