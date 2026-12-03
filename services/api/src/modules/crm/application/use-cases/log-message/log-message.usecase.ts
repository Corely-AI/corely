import { Injectable } from "@nestjs/common";
import { CrmRecordLinksService } from "../../services/crm-record-links.service";
import {
  BaseUseCase,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  RequireTenant,
  ok,
  err,
} from "@corely/kernel";
import type { LogMessageInput, LogMessageOutput } from "@corely/contracts";
import type { ActivityRepoPort } from "../../ports/activity-repository.port";
import { ActivityEntity } from "../../../domain/activity.entity";
import { toActivityDto } from "../../mappers/activity-dto.mapper";

const SAFE_SCHEMES = ["https://", "mailto:"];

@RequireTenant()
@Injectable()
export class LogMessageUseCase extends BaseUseCase<LogMessageInput, LogMessageOutput> {
  constructor(
    private readonly activityRepo: ActivityRepoPort,
    private readonly clock: ClockPort,
    private readonly idGenerator: IdGeneratorPort,
    logger: LoggerPort,
    private readonly links: CrmRecordLinksService
  ) {
    super({ logger });
  }

  protected validate(input: LogMessageInput): LogMessageInput {
    if (!input.dealId) {
      throw new ValidationError("dealId is required");
    }
    if (!input.channelKey) {
      throw new ValidationError("channelKey is required");
    }
    if (input.openUrl) {
      const lower = input.openUrl.toLowerCase();
      if (!SAFE_SCHEMES.some((scheme) => lower.startsWith(scheme))) {
        throw new ValidationError("Invalid URL scheme");
      }
    }
    return input;
  }

  protected async handle(
    input: LogMessageInput,
    ctx: UseCaseContext
  ): Promise<Result<LogMessageOutput, UseCaseError>> {
    await this.links.assertValid(ctx.tenantId, input);
    const now = this.clock.now();
    const activity = ActivityEntity.create({
      id: this.idGenerator.newId(),
      tenantId: ctx.tenantId,
      type: "COMMUNICATION",
      subject: input.subject || `${input.channelKey} message`,
      body: input.body ?? null,
      channelKey: input.channelKey,
      direction: input.direction === "inbound" ? "INBOUND" : "OUTBOUND",
      communicationStatus: "LOGGED",
      messageDirection: input.direction ?? "outbound",
      messageTo: input.to ?? null,
      openUrl: input.openUrl ?? null,
      toRecipients: input.to ? [input.to] : null,
      partyId: null,
      dealId: input.dealId,
      activityDate: input.occurredAt ? new Date(input.occurredAt) : now,
      recordSource: "MANUAL",
      dueAt: null,
      assignedToUserId: ctx.userId ?? null,
      createdByUserId: ctx.userId ?? null,
      createdAt: now,
    });

    await this.activityRepo.create(ctx.tenantId, activity);

    return ok({ activity: toActivityDto(activity) });
  }
}
