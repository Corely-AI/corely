import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  type UnitOfWorkPort,
  ValidationError,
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
    private readonly transactionRunner: UnitOfWorkPort
  ) {
    super({ logger });
  }

  protected validate(input: CreateActivityInput): CreateActivityInput {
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
    const tx = ctx.transaction;
    if (input.partyId && input.dealId && !tx) {
      return this.transactionRunner.withinTransaction((transaction) =>
        this.handle(input, { ...ctx, transaction })
      );
    }
    if (input.partyId && !(await this.parties.identityExists(ctx.tenantId, input.partyId, tx))) {
      return err(new NotFoundError("Customer or contact not found"));
    }
    if (input.dealId) {
      const dealPartyId =
        input.partyId && tx
          ? await this.deals.getPartyIdForActivityLink(ctx.tenantId, input.dealId, tx)
          : (await this.deals.findById(ctx.tenantId, input.dealId, tx))?.partyId;
      if (!dealPartyId) {
        return err(new NotFoundError("Deal not found"));
      }
      if (input.partyId && input.partyId !== dealPartyId) {
        return err(new ValidationError("The deal belongs to a different customer or contact"));
      }
    }
    if (input.leadId && !(await this.leads.findById(ctx.tenantId, input.leadId, tx))) {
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

    await this.activityRepo.create(ctx.tenantId, activity, tx);

    return ok({ activity: toActivityDto(activity) });
  }
}
