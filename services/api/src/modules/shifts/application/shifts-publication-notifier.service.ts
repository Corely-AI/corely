import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  SHIFTS_PUBLICATION_NOTIFICATION_TYPE,
  ShiftsPermissions,
  ShiftsRosterPublishedEventSchema,
  type NotificationIntentPayload,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type TransactionContext } from "@corely/kernel";
import {
  planPublicationDelivery,
  summarizeRosterChanges,
  type PublicationDeliveryPlan,
} from "../domain/publication-diff";
import { ShiftsAccessService } from "./shifts-access.service";
import { SHIFTS_REPOSITORY, type ShiftsRepositoryPort } from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_LINKS, type ShiftsStaffLinksPort } from "./ports/shifts-people.port";
import {
  SHIFTS_SETTINGS_REPOSITORY,
  type ShiftsSettingsRepositoryPort,
} from "./ports/shifts-settings.port";

/** Publishes one notification through the Notifications module inside the given transaction. */
export type ShiftsNotificationSink = (
  notification: NotificationIntentPayload,
  tx: TransactionContext
) => Promise<void>;

export type ShiftsPublicationDelivery =
  | { action: "delivered"; version: number; notified: string[] }
  | { action: "skip"; reason: "app-disabled" }
  | Extract<PublicationDeliveryPlan, { action: "skip" }>;

/** Stable per (period, version, staff member): the Notifications dedupe key enforces "once". */
export const publicationNotificationKey = (periodId: string, version: number, staffId: string) =>
  `${SHIFTS_PUBLICATION_NOTIFICATION_TYPE}:${periodId}:${version}:${staffId}`;

/**
 * Background delivery for `shifts.roster.published`. Runs under the Shifts workspace lock, skips
 * superseded (older, late or replayed) versions, compares the latest publication with the last
 * delivered one, and notifies each affected staff member's linked account at most once per
 * (period, version, staff). Recipients need `shifts.self.read` and must not have opted out.
 * While Shifts is disabled nothing is recorded as delivered, so the next publication after
 * re-enabling also reports the changes that were withheld.
 */
@Injectable()
export class ShiftsPublicationNotifier {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_SETTINGS_REPOSITORY) private readonly settings: ShiftsSettingsRepositoryPort,
    @Inject(SHIFTS_STAFF_LINKS) private readonly links: ShiftsStaffLinksPort,
    private readonly access: ShiftsAccessService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  deliver(
    tenantId: string,
    raw: unknown,
    publish: ShiftsNotificationSink
  ): Promise<ShiftsPublicationDelivery> {
    const event = ShiftsRosterPublishedEventSchema.parse(raw);
    const scope = { tenantId, workspaceId: event.workspaceId };
    return this.repo.transaction(scope, async (tx) => {
      if (!(await this.access.isEnabled(tenantId, tx))) {
        return { action: "skip", reason: "app-disabled" } as const;
      }
      const period = await this.repo.getPeriod(scope, event.periodId, tx);
      if (!period) {
        return { action: "skip", reason: "unpublished" } as const;
      }
      const plan = planPublicationDelivery({
        eventVersion: event.version,
        latestVersion: period.publishedVersion,
        archived: period.status === "ARCHIVED",
        lastDeliveredVersion: await this.settings.getDeliveredVersion(scope, period.id, tx),
      });
      if (plan.action === "skip") {
        return plan;
      }
      const latest = await this.repo.getPublication(scope, period.id, event.version, tx);
      if (!latest) {
        return { action: "skip", reason: "unknown-version" } as const;
      }
      const baseline =
        plan.baselineVersion === null
          ? null
          : await this.repo.getPublication(scope, period.id, plan.baselineVersion, tx);
      const summary = summarizeRosterChanges(baseline, latest.shifts);
      const links = new Map(
        (await this.links.links(scope, tx)).map((link) => [link.staffId, link])
      );
      const notified: string[] = [];
      for (const change of summary.staff) {
        const accountId = links.get(change.staffId)?.accountId;
        if (!accountId || links.get(change.staffId)?.archived) {
          continue;
        }
        const preferences = await this.settings.getPreferences(scope, accountId, tx);
        if (preferences?.publicationNotifications === false) {
          continue;
        }
        if (!(await this.canReadOwnSchedule(tenantId, event.workspaceId, accountId, tx))) {
          continue;
        }
        const counts = {
          added: change.added.length,
          changed: change.changed.length,
          removed: change.removed.length,
        };
        await publish(
          {
            tenantId,
            workspaceId: event.workspaceId,
            recipientUserIds: [accountId],
            type: SHIFTS_PUBLICATION_NOTIFICATION_TYPE,
            severity: "info",
            title: "Your published shifts changed",
            body: `${period.name}: ${counts.added} new, ${counts.changed} changed, ${counts.removed} removed (version ${latest.version}).`,
            resource: {
              module: "shifts",
              entityType: "my-shifts",
              entityId: period.id,
              url: "/shifts/me",
            },
            data: { periodId: period.id, version: latest.version, ...counts },
            dedupeKey: publicationNotificationKey(period.id, latest.version, change.staffId),
            createdAt: this.clock.now().toISOString(),
          },
          tx
        );
        notified.push(change.staffId);
      }
      await this.settings.saveDeliveredVersion(scope, period.id, latest.version, tx);
      return { action: "delivered", version: latest.version, notified } as const;
    });
  }

  private async canReadOwnSchedule(
    tenantId: string,
    workspaceId: string,
    userId: string,
    tx: TransactionContext
  ): Promise<boolean> {
    try {
      await this.access.authorize(
        { tenantId, workspaceId, userId },
        [ShiftsPermissions.selfRead],
        tx
      );
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return false;
      }
      throw error;
    }
  }
}
