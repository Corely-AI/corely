import {
  BaseUseCase,
  type LoggerPort,
  type ClockPort,
  type InvoiceEmailDelivery,
  type TenantTimeZonePort,
  NotFoundError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  err,
  ok,
  RequireTenant,
} from "@corely/kernel";
import { type InvoiceRepoPort } from "../../ports/invoice-repository.port";
import { type GetInvoiceByIdCommand, type GetInvoiceByIdResult } from "./types";
import { toInvoiceDto } from "../shared/invoice-dto.mapper";
import { reminderLocalDate } from "../../helpers/reminder-schedule";
import { buildInvoiceCapabilities } from "../../../domain/invoice-capabilities.builder";

type Deps = {
  logger: LoggerPort;
  invoiceRepo: InvoiceRepoPort;
  clock?: ClockPort;
  tenantTimeZone?: TenantTimeZonePort;
  deliveries?: {
    listRecentForInvoice(workspaceId: string, invoiceId: string): Promise<InvoiceEmailDelivery[]>;
  };
};

@RequireTenant()
export class GetInvoiceByIdUseCase extends BaseUseCase<
  GetInvoiceByIdCommand,
  GetInvoiceByIdResult
> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  protected validate(input: GetInvoiceByIdCommand): GetInvoiceByIdCommand {
    if (!input.invoiceId) {
      throw new ValidationError("invoiceId is required");
    }

    return input;
  }

  protected async handle(
    input: GetInvoiceByIdCommand,
    ctx: UseCaseContext
  ): Promise<Result<GetInvoiceByIdResult, UseCaseError>> {
    if (!ctx.workspaceId) {
      return err(new ValidationError("workspaceId missing from context"));
    }

    const invoice = await this.useCaseDeps.invoiceRepo.findById(ctx.workspaceId, input.invoiceId);
    if (!invoice) {
      return err(
        new NotFoundError("Invoice not found", { invoiceId: input.invoiceId }, "INVOICE_NOT_FOUND")
      );
    }

    const { tenantTimeZone, clock, deliveries } = this.useCaseDeps;
    const [configuredTimeZone, deliveryRows] = await Promise.all([
      ctx.tenantId && tenantTimeZone?.getTenantTimeZone(ctx.tenantId),
      deliveries?.listRecentForInvoice(ctx.workspaceId, invoice.id),
    ]);
    const timeZone = configuredTimeZone || "UTC";
    const now = clock?.now() ?? new Date();
    const capabilities = buildInvoiceCapabilities(invoice, reminderLocalDate(now, timeZone));

    return ok({
      invoice: {
        ...toInvoiceDto(invoice),
        receivablesTimeZone: timeZone,
        emailDeliveries: deliveryRows?.map(({ id, to, status, createdAt, updatedAt }) => ({
          id,
          to,
          status,
          createdAt: createdAt.toISOString(),
          updatedAt: updatedAt.toISOString(),
        })),
      },
      capabilities,
    });
  }
}
