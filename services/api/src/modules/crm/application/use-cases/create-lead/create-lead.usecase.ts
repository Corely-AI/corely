import {
  BaseUseCase,
  type UseCaseContext,
  type Result,
  type UseCaseError,
  ValidationError,
  ok,
  err,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  RequireTenant,
  type AuditPort,
  type OutboxPort,
} from "@corely/kernel";
import { CreateLeadInput, CreateLeadOutput } from "@corely/contracts";
import { LeadAggregate, LeadSource } from "../../../domain/lead.aggregate";
import type { LeadRepoPort } from "../../ports/lead-repository.port";

import type { LeadEditingService } from "../../services/lead-editing.service";
type Deps = {
  editing: LeadEditingService;
  clock: ClockPort;
  idGenerator: IdGeneratorPort;
  logger: LoggerPort;
  leadRepo: LeadRepoPort;

  audit: AuditPort;
  outbox: OutboxPort;
};

@RequireTenant()
export class CreateLeadUseCase extends BaseUseCase<CreateLeadInput, CreateLeadOutput> {
  constructor(private readonly deps: Deps) {
    super({ logger: deps.logger });
  }

  protected validate(input: CreateLeadInput): CreateLeadInput {
    // Basic validation
    return input;
  }

  protected async handle(
    input: CreateLeadInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateLeadOutput, UseCaseError>> {
    if (!ctx.tenantId) {
      return err(new ValidationError("Tenant ID required"));
    }

    if (!ctx.transaction) {
      return this.deps.editing.run(
        ctx,
        "crm.lead.create",
        input.idempotencyKey ?? this.deps.idGenerator.newId(),
        input,
        (tx) => this.handle(input, { ...ctx, transaction: tx })
      );
    }
    await this.deps.editing.validate(ctx.tenantId, input, ctx.transaction);
    const txArgs = [ctx.transaction] as const;
    const now = this.deps.clock.now();
    const lead = LeadAggregate.create({
      id: this.deps.idGenerator.newId(),
      tenantId: ctx.tenantId,
      title: input.title,
      personId: input.personId,
      companyId: input.companyId,
      source: input.source as LeadSource,
      firstName: input.firstName,
      lastName: input.lastName,
      companyName: input.companyName,
      email: input.email,
      phone: input.phone,
      ownerUserId: input.ownerUserId,
      notes: input.notes,
      createdAt: now,
    });

    await this.deps.leadRepo.create(ctx.tenantId, lead, ...txArgs);
    await this.deps.audit.log(
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId ?? "system",
        action: "crm.lead.create",
        entityType: "lead",
        entityId: lead.id,
        metadata: { source: lead.source, status: lead.status },
      },
      ...txArgs
    );
    await this.deps.outbox.enqueue(
      {
        eventType: "crm.lead.created",
        tenantId: ctx.tenantId,
        correlationId: ctx.correlationId,
        payload: { leadId: lead.id },
      },
      ...txArgs
    );

    return ok({
      lead: {
        id: lead.id,
        title: lead.title,
        personId: lead.personId,
        companyId: lead.companyId,
        linkVersion: lead.linkVersion,
        tenantId: lead.tenantId,
        source: lead.source,
        status: lead.status,
        firstName: lead.firstName,
        lastName: lead.lastName,
        companyName: lead.companyName,
        email: lead.email,
        phone: lead.phone,
        ownerUserId: lead.ownerUserId,
        convertedDealId: lead.convertedDealId,
        convertedPartyId: lead.convertedPartyId,
        convertedCompanyId: lead.convertedCompanyId ?? null,
        lastRepliedAt: lead.lastRepliedAt ? lead.lastRepliedAt.toISOString() : null,
        notes: lead.notes,
        createdAt: lead.createdAt.toISOString(),
        updatedAt: lead.updatedAt.toISOString(),
      },
    });
  }
}
