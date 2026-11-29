import {
  BaseUseCase,
  ConflictError,
  type IdGeneratorPort,
  type LoggerPort,
  NotFoundError,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  buildIdempotencyKey,
  err,
  ok,
  RequireTenant,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
  isErr,
} from "@corely/kernel";
import { type SendInvoiceInput, type SendInvoiceOutput } from "@corely/contracts";
import { InvoiceChangedError, type InvoiceRepoPort } from "../../ports/invoice-repository.port";
import type { InvoiceAggregate } from "../../../domain/invoice.aggregate";
import {
  type OutboxPort,
  type TenantTimeZonePort,
  type InvoiceEmailDeliveryRepoPort,
  type InvoiceReminderStatePort,
  type InvoiceReminderSettingsPort,
} from "@corely/kernel";
import { createHash } from "crypto";
import { computeNextReminderAt, reminderLocalDate } from "../../helpers/reminder-schedule";
import type { AuditPort } from "@corely/kernel";

type Deps = {
  logger: LoggerPort;
  invoiceRepo: InvoiceRepoPort;
  deliveryRepo: InvoiceEmailDeliveryRepoPort;
  outbox: OutboxPort;
  unitOfWork: UnitOfWorkPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  reminderState: InvoiceReminderStatePort;
  reminderSettings: InvoiceReminderSettingsPort;
  audit: AuditPort;
  tenantTimeZone: TenantTimeZonePort;
};

@RequireTenant()
export class SendInvoiceUseCase extends BaseUseCase<SendInvoiceInput, SendInvoiceOutput> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  protected async handle(
    input: SendInvoiceInput,
    ctx: UseCaseContext
  ): Promise<Result<SendInvoiceOutput, UseCaseError>> {
    const { tenantId, workspaceId } = ctx;
    if (!workspaceId || !tenantId) {
      return err(new ValidationError("Tenant and workspace context are required"));
    }

    // 1. Validate invoice exists + belongs to workspace
    const invoice = await this.useCaseDeps.invoiceRepo.findById(ctx.workspaceId, input.invoiceId);
    if (!invoice) {
      return err(new NotFoundError("Invoice not found"));
    }

    // 2. Confirm invoice is in a sendable state (ISSUED or SENT allowed, DRAFT not allowed)
    if (invoice.status === "DRAFT") {
      return err(new ConflictError("Cannot send a draft invoice. Please finalize it first."));
    }

    if (invoice.status === "CANCELED") {
      return err(new ConflictError("Cannot send a canceled invoice."));
    }

    const { deliveryRepo, outbox, unitOfWork, clock, idGenerator, tenantTimeZone, audit } =
      this.useCaseDeps;
    const isReminder = input.reminderDueCents !== undefined;
    const scheduled = ctx.metadata?.scheduledInvoiceReminder === true;
    const reminderDate = isReminder
      ? reminderLocalDate(clock.now(), (await tenantTimeZone.getTenantTimeZone(tenantId)) ?? "UTC")
      : undefined;
    const idempotencyKey =
      input.idempotencyKey ??
      (reminderDate
        ? buildIdempotencyKey("invoice-reminder-reviewed", input.invoiceId, reminderDate)
        : this.generateIdempotencyKey(input.invoiceId, input.to));

    const findExisting = async (tx: TransactionContext) =>
      (await deliveryRepo.findByIdempotencyKey(workspaceId, idempotencyKey, tx)) ??
      (reminderDate
        ? await deliveryRepo.findByReminderDate(workspaceId, input.invoiceId, reminderDate, tx)
        : null);

    const result = await unitOfWork.withinTransaction(
      async (tx): Promise<Result<SendInvoiceOutput, UseCaseError>> => {
        const replay = async () => {
          const existing = await findExisting(tx);
          if (!existing) {
            return null;
          }
          if (
            existing.invoiceId !== input.invoiceId ||
            existing.to.toLowerCase() !== input.to.toLowerCase()
          ) {
            return err(
              new ConflictError(
                "This email request has already been used for a different invoice or recipient."
              )
            );
          }
          return ok({ deliveryId: existing.id, status: existing.status });
        };
        const previous = await replay();
        if (previous) {
          return previous;
        }

        if (reminderDate) {
          if (!scheduled && (!ctx.userId || !input.message?.trim())) {
            return err(
              new ValidationError("Review the reminder recipient and message before sending.")
            );
          }
          if (invoice.status !== "SENT" || invoice.totals.dueCents !== input.reminderDueCents) {
            return err(
              new ConflictError(
                "The outstanding balance has changed. Refresh the invoice before sending a reminder."
              )
            );
          }
          if (invoice.dueDate && invoice.dueDate >= reminderDate) {
            return err(new ConflictError("The invoice is not overdue in the tenant's timezone."));
          }
          if (!scheduled && !invoice.dueDate) {
            return err(new ConflictError("A reviewed reminder requires an invoice due date."));
          }
        }

        const deliveryId = idGenerator.newId();
        const created = await deliveryRepo.createIfAbsent(
          {
            id: deliveryId,
            tenantId: workspaceId,
            invoiceId: input.invoiceId,
            to: input.to,
            status: "QUEUED",
            provider: process.env.EMAIL_PROVIDER ?? "resend",
            idempotencyKey,
            reminderDate,
          },
          tx
        );
        if (!created) {
          return (
            (await replay()) ??
            err(new ConflictError("The delivery could not be queued. Try again."))
          );
        }

        await outbox.enqueue(
          {
            tenantId: workspaceId,
            eventType: "invoice.email.requested",
            payload: {
              deliveryId,
              invoiceId: input.invoiceId,
              to: input.to,
              cc: input.cc,
              bcc: input.bcc,
              subject: input.subject,
              message: input.message,
              attachPdf: input.attachPdf,
              locale: input.locale,
              idempotencyKey: buildIdempotencyKey("invoice-delivery", deliveryId),
              correlateProviderCallback: true,
              ...(isReminder ? { reminderRevision: invoice.revision } : {}),
            },
            correlationId: ctx.correlationId,
          },
          tx
        );

        if (isReminder && !scheduled) {
          await audit.log(
            {
              tenantId,
              userId: ctx.userId!,
              action: "invoice.reminder.reviewed",
              entityType: "Invoice",
              entityId: invoice.id,
              metadata: {
                workspaceId,
                deliveryId,
                reminderDate,
                outstandingCents: input.reminderDueCents,
              },
            },
            tx
          );
        }
        return ok({ deliveryId, status: "QUEUED" });
      }
    );

    if (!isErr(result) && !isReminder) {
      await this.ensureSentAndReminderState(invoice, ctx);
    }
    return result;
  }

  private async ensureSentAndReminderState(invoice: InvoiceAggregate, ctx: UseCaseContext) {
    const now = this.useCaseDeps.clock.now();
    if (invoice.status !== "SENT" && !invoice.sentAt) {
      const expectedRevision: number = invoice.revision;
      invoice.markSent(now, now);
      try {
        await this.useCaseDeps.invoiceRepo.save(ctx.workspaceId!, invoice, { expectedRevision });
      } catch (error) {
        if (!(error instanceof InvoiceChangedError)) {
          throw error;
        }
        const current = await this.useCaseDeps.invoiceRepo.findById(ctx.workspaceId!, invoice.id);
        if (current?.status !== "SENT" && !(current?.status === "PAID" && current.sentAt)) {
          throw error;
        }
        invoice = current;
      }
    }

    const policy = await this.useCaseDeps.reminderSettings.getPolicy(
      ctx.tenantId,
      ctx.workspaceId!
    );
    if (
      policy.automaticSend !== false &&
      policy.maxReminders > 0 &&
      policy.startAfterDays > 0 &&
      invoice.totals.dueCents > 0
    ) {
      const existingState = await this.useCaseDeps.reminderState.findByInvoice(
        ctx.tenantId,
        invoice.id
      );
      if (existingState) {
        return;
      }
      const tenantTz =
        (await this.useCaseDeps.tenantTimeZone.getTenantTimeZone(ctx.tenantId)) ?? "UTC";
      const sentAt = invoice.sentAt ?? now;
      const nextReminderAt = await computeNextReminderAt({
        tenantTimeZone: tenantTz,
        baseInstant: sentAt,
        intervalDays: policy.startAfterDays,
        notBeforeLocalDate: invoice.dueDate ?? undefined,
        sendOnlyOnWeekdays: policy.sendOnlyOnWeekdays,
      });

      await this.useCaseDeps.reminderState.upsertInitialState({
        id: this.useCaseDeps.idGenerator.newId(),
        tenantId: ctx.tenantId,
        workspaceId: ctx.workspaceId!,
        invoiceId: invoice.id,
        nextReminderAt,
      });

      await this.useCaseDeps.audit.log({
        tenantId: ctx.tenantId,
        userId: ctx.userId ?? "system",
        action: "invoice.reminder.state.initialized",
        entityType: "Invoice",
        entityId: invoice.id,
        metadata: {
          nextReminderAt: nextReminderAt.toISOString(),
          startAfterDays: policy.startAfterDays,
          maxReminders: policy.maxReminders,
        },
      });
    }
  }

  private generateIdempotencyKey(invoiceId: string, to: string): string {
    const hash = createHash("sha256").update(to).digest("hex").slice(0, 16);
    return buildIdempotencyKey("invoice-send", invoiceId, hash);
  }
}
