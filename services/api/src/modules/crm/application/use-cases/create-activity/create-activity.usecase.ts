import { Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  BaseUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  isErr,
  type TransactionalIdempotencyPort,
  type AuditPort,
  type OutboxPort,
  NotFoundError,
  RequireTenant,
  ok,
  err,
} from "@corely/kernel";
import type { CreateActivityInput, CreateActivityOutput } from "@corely/contracts";
import type { ActivityRepoPort } from "../../ports/activity-repository.port";
import { ActivityEntity } from "../../../domain/activity.entity";
import { toActivityDto } from "../../mappers/activity-dto.mapper";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import type { LeadRepoPort } from "../../ports/lead-repository.port";
import type { PartyQueryPort } from "../../../../party/public";

@RequireTenant()
@Injectable()
export class CreateActivityUseCase extends BaseUseCase<CreateActivityInput, CreateActivityOutput> {
  constructor(
    private readonly activityRepo: ActivityRepoPort,
    private readonly clock: ClockPort,
    private readonly idGenerator: IdGeneratorPort,
    logger: LoggerPort,
    private readonly parties: PartyQueryPort,
    private readonly deals: DealRepoPort,
    private readonly leads: LeadRepoPort,
    private readonly commands: TransactionalIdempotencyPort,
    private readonly audit: AuditPort,
    private readonly outbox: OutboxPort
  ) {
    super({ logger });
  }

  protected validate(input: CreateActivityInput): CreateActivityInput {
    if (![input.leadId, input.partyId, input.dealId].some((id) => id?.trim())) {
      throw new ValidationError("Select an existing lead, customer, or deal for the activity");
    }
    if (
      input.metadata &&
      Object.keys(input.metadata).some(
        (key) => key.startsWith("crmCalendar") || key.startsWith("crmOutreach")
      )
    ) {
      throw new ValidationError("Use the owning CRM command for this activity");
    }
    if (input.providerKey?.startsWith("crm-mail-")) {
      throw new ValidationError("Use the mailbox send command");
    }
    if (input.metadata?.crmPinned !== undefined) {
      throw new ValidationError("Use the note pin command");
    }
    if (
      input.attachments?.some(
        (attachment) =>
          typeof attachment.id === "string" && attachment.id.startsWith("crm-note-private-")
      )
    ) {
      throw new ValidationError("Upload note documents through the attachment command");
    }
    if (!input.subject.trim()) {
      throw new ValidationError("Activity subject is required");
    }
    if (input.type === "COMMUNICATION" && !input.channelKey) {
      throw new ValidationError("Communication activity requires channelKey");
    }
    return input;
  }

  protected async handle(
    input: CreateActivityInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateActivityOutput, UseCaseError>> {
    if (ctx.transaction) {
      return this.create(input, ctx);
    }
    const { idempotencyKey, ...fields } = input;
    return ok(
      await this.commands.runTransactional(
        JSON.stringify([
          "crm.activity.create",
          ctx.tenantId,
          ctx.userId,
          idempotencyKey ?? randomUUID(),
        ]),
        async (tx) => {
          const result = await this.create(input, { ...ctx, transaction: tx });
          if (isErr(result)) {
            throw result.error;
          }
          return result.value;
        },
        createHash("sha256").update(JSON.stringify(fields)).digest("hex")
      )
    );
  }

  recordMailboxOutreach(
    input: CreateActivityInput,
    ctx: UseCaseContext & {
      transaction: NonNullable<UseCaseContext["transaction"]>;
    }
  ) {
    return this.create(input, ctx, true);
  }

  private async create(
    input: CreateActivityInput,
    ctx: UseCaseContext,
    mailboxOutreach = false
  ): Promise<Result<CreateActivityOutput, UseCaseError>> {
    if (
      input.partyId &&
      !(await this.parties.identityExists(ctx.tenantId, input.partyId, ctx.transaction))
    ) {
      return err(new NotFoundError("Customer or contact not found"));
    }
    if (input.dealId) {
      const dealPartyId = ctx.transaction
        ? await this.deals.getPartyIdForActivityLink(ctx.tenantId, input.dealId, ctx.transaction)
        : (await this.deals.findById(ctx.tenantId, input.dealId, ctx.transaction))?.partyId;
      if (!dealPartyId) {
        return err(new NotFoundError("Deal not found"));
      }
      if (
        !mailboxOutreach &&
        input.partyId &&
        !(
          await this.parties.identityGroupIds(ctx.tenantId, input.partyId, ctx.transaction)
        ).includes(dealPartyId)
      ) {
        return err(new ValidationError("The deal belongs to a different customer or contact"));
      }
    }
    if (input.leadId && !(await this.leads.findById(ctx.tenantId, input.leadId, ctx.transaction))) {
      return err(new NotFoundError("Lead not found"));
    }

    const now = this.clock.now();
    const activity = ActivityEntity.create({
      id: this.idGenerator.newId(),
      tenantId: ctx.tenantId,
      type: input.type,
      subject: input.subject,
      body: input.body,
      channelKey: input.channelKey ?? null,
      direction:
        input.type === "COMMUNICATION"
          ? input.direction
          : (input.direction ??
            (input.messageDirection
              ? input.messageDirection.toUpperCase() === "INBOUND"
                ? "INBOUND"
                : "OUTBOUND"
              : null)),
      communicationStatus:
        input.type === "COMMUNICATION" ? (input.communicationStatus ?? "LOGGED") : null,
      messageDirection: input.direction
        ? input.direction.toLowerCase()
        : (input.messageDirection ?? null),
      messageTo: input.messageTo ?? null,
      openUrl: input.openUrl ?? null,
      leadId: input.leadId ?? null,
      partyId: input.partyId,
      dealId: input.dealId,
      activityDate: input.activityDate ? new Date(input.activityDate) : now,
      ownerId: input.assignedToUserId ?? ctx.userId ?? null,
      recordSource: input.recordSource ?? "MANUAL",
      recordSourceDetails: input.recordSourceDetails ?? null,
      toRecipients: input.to ?? null,
      ccRecipients: input.cc ?? null,
      participants: input.participants ?? null,
      threadKey: input.threadKey ?? null,
      externalThreadId: input.externalThreadId ?? null,
      externalMessageId: input.externalMessageId ?? null,
      providerKey: input.providerKey ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      rawProviderPayload: input.rawProviderPayload ?? null,
      attachments: input.attachments ?? null,
      dueAt: input.dueAt ? new Date(input.dueAt) : null,
      assignedToUserId: input.assignedToUserId ?? ctx.userId ?? null,
      createdByUserId: ctx.userId ?? null,
      createdAt: now,
      outcome: input.outcome ?? null,
      durationSeconds: input.durationSeconds ?? null,
      location: input.location ?? null,
      attendees: input.attendees ?? null,
      metadata: input.metadata ?? null,
    });

    await this.activityRepo.create(ctx.tenantId, activity, ctx.transaction);
    const payload = {
      activityId: activity.id,
      type: activity.type,
      dealId: activity.dealId,
      partyId: activity.partyId,
    };
    await this.audit.log(
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId ?? "system",
        action: "crm.activity.created",
        entityType: "crm.activity",
        entityId: activity.id,
        metadata: payload,
      },
      ctx.transaction
    );
    await this.outbox.enqueue(
      { tenantId: ctx.tenantId, eventType: "crm.activity.created", payload },
      ctx.transaction
    );

    return ok({ activity: toActivityDto(activity) });
  }
}
