import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  NOTIFICATION_BROADCAST_TYPE,
  NOTIFICATION_EVENTS,
  type ListNotificationBroadcastsRequest,
  type ListNotificationBroadcastsResponse,
  type NotificationBroadcast,
  type NotificationBroadcastAudience,
  type NotificationIntentPayload,
  type ReviewNotificationBroadcastRequest,
  type ReviewNotificationBroadcastResponse,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type OutboxPort,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { buildPageInfo } from "../../../../shared/http/pagination";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { ListWorkspaceMembersUseCase } from "../../../workspaces";
import {
  BROADCAST_REVIEW_TTL_MS,
  broadcastDedupeKey,
  broadcastRoute,
} from "../../domain/notification-broadcast";
import {
  NOTIFICATION_BROADCAST_REPOSITORY,
  type BroadcastRecord,
  type BroadcastScope,
  type NotificationBroadcastRepositoryPort,
} from "../ports/notification-broadcast.repository.port";

/**
 * Sends a written message to workspace members in two steps. Review stores the message and its
 * exact recipients; send claims that draft once and hands it to the existing notification intent
 * event, so delivery, deduplication and retries stay with the background runtime.
 */
@Injectable()
export class NotificationBroadcastUseCase {
  constructor(
    @Inject(NOTIFICATION_BROADCAST_REPOSITORY)
    private readonly repo: NotificationBroadcastRepositoryPort,
    private readonly members: ListWorkspaceMembersUseCase,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async review(
    input: ReviewNotificationBroadcastRequest,
    ctx: UseCaseContext
  ): Promise<ReviewNotificationBroadcastResponse> {
    const { scope, userId } = this.requireActor(ctx);
    const recipientUserIds = await this.resolveRecipients(input.audience, scope, userId);
    const now = this.clock.now();
    const draft = {
      id: randomUUID(),
      createdByUserId: userId,
      title: input.title,
      body: input.body,
      destination: input.destination ?? null,
      audienceKind: input.audience.kind,
      recipientUserIds,
      expiresAt: new Date(now.getTime() + BROADCAST_REVIEW_TTL_MS),
    };
    await this.repo.saveDraft(scope, draft, now);
    return {
      id: draft.id,
      recipientCount: recipientUserIds.length,
      expiresAt: draft.expiresAt.toISOString(),
    };
  }

  /** Repeating a send returns the original broadcast. */
  async send(id: string, ctx: UseCaseContext): Promise<NotificationBroadcast> {
    const { scope, userId } = this.requireActor(ctx);
    const now = this.clock.now();
    const claimed = await this.unitOfWork.withinTransaction(async (tx) => {
      const broadcast = await this.repo.claimDraft(scope, userId, id, now, tx);
      if (!broadcast) {
        return null;
      }
      const payload: NotificationIntentPayload = {
        ...scope,
        recipientUserIds: broadcast.recipientUserIds,
        type: NOTIFICATION_BROADCAST_TYPE,
        severity: "info",
        title: broadcast.title,
        body: broadcast.body,
        resource: {
          module: "notifications",
          entityType: "broadcast",
          entityId: id,
          url: broadcastRoute(broadcast.destination),
        },
        dedupeKey: broadcastDedupeKey(id),
        createdAt: now.toISOString(),
      };
      await this.outbox.enqueue(
        {
          eventType: NOTIFICATION_EVENTS.INTENT,
          tenantId: scope.tenantId,
          payload,
          correlationId: ctx.correlationId,
        },
        tx
      );
      await this.audit.log(
        {
          tenantId: scope.tenantId,
          userId,
          action: "notifications.broadcast.sent",
          entityType: "NotificationBroadcast",
          entityId: id,
          metadata: {
            workspaceId: scope.workspaceId,
            audienceKind: broadcast.audienceKind,
            recipientCount: broadcast.recipientUserIds.length,
          },
        },
        tx
      );
      return broadcast;
    });
    const broadcast = claimed ?? (await this.repo.findSent(scope, userId, id));
    if (!broadcast) {
      throw new ConflictException(
        "This recipient review is no longer valid. Review the recipients again."
      );
    }
    const [result] = await this.toResponse(scope, [broadcast]);
    return result;
  }

  async list(
    input: ListNotificationBroadcastsRequest,
    ctx: UseCaseContext
  ): Promise<ListNotificationBroadcastsResponse> {
    const { scope } = this.requireActor(ctx);
    const { items, total } = await this.repo.listSent(scope, input.page, input.pageSize);
    return {
      items: await this.toResponse(scope, items),
      pageInfo: buildPageInfo(total, input.page, input.pageSize),
    };
  }

  private requireActor(ctx: UseCaseContext): { scope: BroadcastScope; userId: string } {
    if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
      throw new BadRequestException("Open a workspace to send notifications.");
    }
    return {
      scope: { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
      userId: ctx.userId,
    };
  }

  private async resolveRecipients(
    audience: NotificationBroadcastAudience,
    scope: BroadcastScope,
    userId: string
  ): Promise<string[]> {
    const { members } = await this.members.execute({ ...scope, userId });
    const active = members
      .filter((member) => member.status === "ACTIVE")
      .map((member) => member.userId);
    if (audience.kind === "ALL") {
      return active;
    }
    const activeIds = new Set(active);
    if (audience.userIds.some((id) => !activeIds.has(id))) {
      throw new BadRequestException(
        "Some selected people are no longer active in this workspace. Update the selection."
      );
    }
    return audience.userIds;
  }

  private async toResponse(
    scope: BroadcastScope,
    broadcasts: BroadcastRecord[]
  ): Promise<NotificationBroadcast[]> {
    const delivered = await this.repo.countDelivered(
      scope,
      broadcasts.map(({ id }) => broadcastDedupeKey(id))
    );
    return broadcasts.flatMap((broadcast) => {
      if (!broadcast.sentAt) {
        return [];
      }
      const deliveredCount = delivered.get(broadcastDedupeKey(broadcast.id));
      return {
        id: broadcast.id,
        title: broadcast.title,
        audienceKind: broadcast.audienceKind,
        status: deliveredCount === undefined ? ("SENDING" as const) : ("DELIVERED" as const),
        recipientCount: broadcast.recipientUserIds.length,
        deliveredCount: deliveredCount ?? 0,
        sentAt: broadcast.sentAt.toISOString(),
      };
    });
  }
}
