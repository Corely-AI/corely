import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  ValidationError,
  RequireTenant,
  ok,
  type ClockPort,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  type TransactionContext,
  type TransactionalIdempotencyPort,
  type AuditPort,
  type OutboxPort,
} from "@corely/kernel";
import {
  CommunicationWebhookInputSchema,
  CommunicationStatusChangedFactSchema,
  type CommunicationWebhookInput,
  type CommunicationWebhookOutput,
  type CommunicationStatus,
} from "@corely/contracts";
import type { ActivityRepoPort } from "../../ports/activity-repository.port";
import { stableDigest } from "../../../../../shared/utils/stable-digest";
const statusOrder: Record<CommunicationStatus, number> = {
  LOGGED: 0,
  DRAFT: 1,
  QUEUED: 2,
  SENT: 3,
  DELIVERED: 4,
  READ: 5,
  FAILED: 6,
};
@RequireTenant()
@Injectable()
export class ProcessCommunicationWebhookUseCase extends BaseUseCase<
  CommunicationWebhookInput,
  CommunicationWebhookOutput
> {
  constructor(
    private readonly activityRepo: ActivityRepoPort,
    private readonly clock: ClockPort,
    logger: LoggerPort,
    private readonly commands: TransactionalIdempotencyPort,
    private readonly audit: AuditPort,
    private readonly outbox: OutboxPort
  ) {
    super({ logger });
  }
  protected validate(input: CommunicationWebhookInput): CommunicationWebhookInput {
    const parsed = CommunicationWebhookInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError("Invalid communication callback");
    }
    return parsed.data;
  }
  protected async handle(
    input: CommunicationWebhookInput,
    ctx: UseCaseContext
  ): Promise<Result<CommunicationWebhookOutput, UseCaseError>> {
    if (input.tenantId !== ctx.tenantId) {
      throw new ValidationError("Callback tenant does not match authenticated context");
    }
    const apply = async (tx: TransactionContext): Promise<CommunicationWebhookOutput> => {
      const found = await this.activityRepo.findCommunicationByExternalMessageId(
        ctx.tenantId,
        input.providerKey,
        input.externalMessageId,
        tx
      );
      if (found) {
        await this.activityRepo.lock(ctx.tenantId, found.id, tx);
      }
      const activity = found ? await this.activityRepo.findById(ctx.tenantId, found.id, tx) : null;
      const previous = await this.activityRepo.lastCommunicationWebhookAt(
        ctx.tenantId,
        input.providerKey,
        input.externalMessageId,
        tx
      );
      const eventAt = new Date(input.eventTimestamp);
      const inserted = await this.activityRepo.upsertWebhookEvent(
        {
          tenantId: ctx.tenantId,
          providerKey: input.providerKey,
          channelKey: input.channelKey,
          externalMessageId: input.externalMessageId,
          eventType: input.eventType,
          eventTimestamp: eventAt,
          payload: input.payload,
          activityId: activity?.id,
        },
        tx
      );
      if (!inserted) {
        return { ok: true };
      }
      const newer = !previous || eventAt > previous;
      const tieAdvances =
        previous?.getTime() === eventAt.getTime() &&
        input.status !== undefined &&
        statusOrder[input.status] >
          (activity?.communicationStatus ? statusOrder[activity.communicationStatus] : -1);
      const changed = !!(activity && input.status && (newer || tieAdvances));
      if (activity && input.status && changed) {
        activity.setCommunicationStatus(input.status, this.clock.now(), {
          externalMessageId: input.externalMessageId,
          externalThreadId: input.externalThreadId ?? null,
          errorCode: input.errorCode ?? null,
          errorMessage: input.errorMessage ?? null,
          rawProviderPayload: input.payload,
        });
        await this.activityRepo.update(ctx.tenantId, activity, tx);
        const payload = CommunicationStatusChangedFactSchema.parse({
          activityId: activity.id,
          status: input.status,
          providerKey: input.providerKey,
          eventTimestamp: input.eventTimestamp,
        });
        await this.outbox.enqueue(
          {
            tenantId: ctx.tenantId,
            eventType: "crm.communication.status.changed",
            payload,
            correlationId: ctx.correlationId,
          },
          tx
        );
      }
      await this.audit.log(
        {
          tenantId: ctx.tenantId,
          userId: ctx.userId ?? "system-worker",
          action: "crm.communication.webhook.applied",
          entityType: "crm.communication",
          entityId: activity?.id ?? input.externalMessageId,
          metadata: {
            providerKey: input.providerKey,
            eventType: input.eventType,
            status: input.status,
            changed,
          },
        },
        tx
      );
      return { ok: true };
    };
    const key = JSON.stringify([
      "crm.communication.webhook",
      ctx.tenantId,
      input.providerKey,
      input.externalMessageId,
      input.eventType,
      input.eventTimestamp,
    ]);
    return ok(
      ctx.transaction
        ? await apply(ctx.transaction)
        : await this.commands.runTransactional(key, apply, stableDigest(input))
    );
  }
}
