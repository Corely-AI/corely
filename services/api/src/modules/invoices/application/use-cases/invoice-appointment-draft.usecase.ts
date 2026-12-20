import { createHash } from "node:crypto";
import type {
  InvoiceAppointmentDraft,
  InvoiceAppointmentSources,
  InvoiceAppointmentSuggestion,
  InvoiceAppointmentSuggestionInput,
} from "@corely/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  isErr,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import type { EnvService } from "@corely/config";
import type { PromptRegistry } from "@corely/prompts";
import type { AiTextPort } from "../../../../shared/ai/ai-text.port";
import { buildPromptContext } from "../../../../shared/prompts/prompt-context";
import type {
  InvoiceAppointmentRepositoryPort,
  InvoiceAppointmentScope,
  InvoiceAppointmentSourcePort,
} from "../ports/invoice-appointment.port";
import type { InvoiceRepoPort } from "../ports/invoice-repository.port";
import type { CreateInvoiceUseCase } from "./create-invoice/create-invoice.usecase";

type Deps = {
  booking: InvoiceAppointmentSourcePort;
  repository: InvoiceAppointmentRepositoryPort;
  invoices: Pick<InvoiceRepoPort, "findById">;
  createInvoice: Pick<CreateInvoiceUseCase, "execute">;
  uow: UnitOfWorkPort;
  audit: AuditPort;
  aiText: AiTextPort;
  prompts: PromptRegistry;
  env: Pick<EnvService, "APP_ENV">;
  canUseAi: (tenantId: string) => Promise<boolean>;
  reserveSuggestion: (scope: InvoiceAppointmentScope, userId: string) => Promise<boolean>;
};

const appointmentPrefixes = { en: "Appointment", de: "Termin", vi: "Lịch hẹn" };

export class InvoiceAppointmentDraftUseCase {
  constructor(private readonly deps: Deps) {}

  async list(day: string, ctx: UseCaseContext): Promise<InvoiceAppointmentSources> {
    const { tenantId, workspaceId, userId } = this.scope(ctx);
    if (!(await this.deps.booking.canRead(ctx))) {
      return { available: false, sources: [] };
    }
    const sources = await this.deps.booking.list({ tenantId, workspaceId }, day, ctx);
    const reviewed = await Promise.all(
      sources.map(async (source) => ({
        ...source,
        alreadyBilled: await this.hasReservation({ tenantId, workspaceId, userId }, source.id),
      }))
    );
    return { available: true, sources: reviewed };
  }

  async create(id: string, input: InvoiceAppointmentDraft, key: string, ctx: UseCaseContext) {
    const scope = this.scope(ctx);
    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    return this.deps.uow.withinTransaction(async (tx) => {
      await this.requireBookingAccess(ctx, tx);
      // The owning Booking query locks the source until its reservation commits.
      const source = await this.deps.booking.read(id, ctx, tx);
      const replay = await this.deps.repository.replay(scope, id, scope.userId, key, tx);
      if (replay) {
        if (replay.fingerprint !== fingerprint) {
          throw new ConflictError(
            "This request key already belongs to a different appointment draft."
          );
        }
        return { invoiceId: replay.invoiceId };
      }
      if (!source) {
        throw new NotFoundError("Billable appointment not found.");
      }
      if (source.version !== input.version) {
        throw new ConflictError("The appointment changed. Refresh and review it before drafting.");
      }
      if (source.customerPartyId && input.customerPartyId !== source.customerPartyId) {
        throw new ValidationError("Select the customer linked to this appointment.");
      }
      if (await this.hasReservation(scope, id, tx)) {
        throw new ConflictError("This appointment is already on an invoice.");
      }

      const day = new Intl.DateTimeFormat("sv-SE", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        timeZone: source.timezone,
      }).format(source.startAt);
      const result = await this.deps.createInvoice.execute(
        {
          appointmentBillingId: id,
          customerPartyId: input.customerPartyId,
          currency: source.currency,
          lineItems: [
            {
              description: [input.description, day, source.reference].join(" · "),
              qty: 1,
              unitPriceCents: input.netAmountCents,
            },
          ],
          transaction: tx,
        },
        ctx
      );
      if (isErr(result)) {
        throw result.error;
      }
      const invoiceId = result.value.invoice.id;
      await this.deps.repository.claimDraft(scope, id, { invoiceId, version: source.version }, tx);
      await this.deps.repository.saveReplay(
        scope,
        id,
        scope.userId,
        key,
        { invoiceId, fingerprint },
        tx
      );
      await this.deps.audit.log(
        {
          tenantId: scope.tenantId,
          userId: scope.userId,
          action: "invoice.created_from_appointment",
          entityType: "Invoice",
          entityId: invoiceId,
          metadata: {
            workspaceId: scope.workspaceId,
            appointmentId: id,
            version: source.version,
            confirmedBillable: input.confirmedBillable,
          },
        },
        tx
      );
      return { invoiceId };
    });
  }

  async suggest(
    id: string,
    input: InvoiceAppointmentSuggestionInput,
    ctx: UseCaseContext
  ): Promise<InvoiceAppointmentSuggestion> {
    const scope = this.scope(ctx);
    if (!(await this.deps.canUseAi(scope.tenantId))) {
      return { status: "unavailable" };
    }
    await this.requireBookingAccess(ctx);
    const source = await this.deps.booking.read(id, ctx);
    if (!source || source.version !== input.version) {
      throw new ConflictError("The appointment changed. Refresh and review it before drafting.");
    }
    if (
      (await this.hasReservation(scope, id)) ||
      !(await this.deps.reserveSuggestion(scope, scope.userId))
    ) {
      return { status: "unavailable" };
    }
    const serviceName = source.serviceName.replace(/\s+/g, " ").trim().slice(0, 160);
    const choices = [serviceName, `${appointmentPrefixes[input.language]} · ${serviceName}`];
    const prompt = this.deps.prompts.render(
      "invoices.copilot.appointment-description",
      buildPromptContext({ env: this.deps.env, tenantId: scope.tenantId }),
      {}
    );
    const choice = await this.deps.aiText
      .generateText({
        systemPrompt: prompt.content,
        userPrompt: JSON.stringify({ language: input.language, choices }),
        temperature: 0,
        maxOutputTokens: 16,
      })
      .catch(() => "");
    if (choice.trim() !== "1" && choice.trim() !== "2") {
      return { status: "unavailable" };
    }
    if (
      !(await this.deps.canUseAi(scope.tenantId)) ||
      (await this.deps.booking.read(id, ctx))?.version !== source.version
    ) {
      return { status: "unavailable" };
    }

    return {
      status: "suggested",
      description: choices[Number(choice.trim()) - 1],
      source: { id, version: source.version },
    };
  }

  async verifyIssuance(
    scope: InvoiceAppointmentScope,
    sourceId: string | null,
    invoiceId: string,
    tx: TransactionContext
  ) {
    const claim = sourceId ? await this.deps.repository.claim(scope, sourceId, tx) : null;
    if (
      !sourceId ||
      !claim ||
      claim.invoiceId !== invoiceId ||
      !(await this.deps.booking.matchesReviewedVersion(scope, sourceId, claim.version, tx))
    ) {
      throw new ConflictError(
        "The appointment changed after review. Cancel the draft and review its source again."
      );
    }
  }

  private scope({ tenantId, workspaceId, userId }: UseCaseContext) {
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Tenant, workspace and user context are required.");
    }
    return { tenantId, workspaceId, userId };
  }

  private async requireBookingAccess(ctx: UseCaseContext, tx?: TransactionContext) {
    if (!(await this.deps.booking.canRead(ctx, tx))) {
      throw new ForbiddenError("Access to workspace appointments is required.");
    }
  }

  private async hasReservation(
    scope: InvoiceAppointmentScope,
    appointmentId: string,
    tx?: TransactionContext
  ) {
    const claim = await this.deps.repository.claim(scope, appointmentId, tx);
    if (!claim) {
      return false;
    }
    const invoice = await this.deps.invoices.findById(scope.workspaceId, claim.invoiceId, tx);
    return !(invoice?.status === "CANCELED" && !invoice.issuedAt);
  }
}
