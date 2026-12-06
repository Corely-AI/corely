import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  PublishRosterPeriodSchema,
  SHIFTS_ROSTER_PUBLISHED_EVENT,
  type RosterPeriod,
  type RosterPeriodView,
  type RosterPublication,
  type RosterPublicationList,
  type ShiftsRosterPublishedEvent,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { z } from "zod";
import { affectedStaffIds, summarizeRosterChanges } from "../domain/publication-diff";
import { assignedStaffIds, publishRosterPeriod } from "../domain/roster-period";
import {
  RosterPermissionSets,
  ShiftsAccessService,
  type ShiftsAuthorization,
} from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import { ShiftsStaffService } from "./shifts-staff.service";
import { changeContext, recordShiftsAudit, requirePeriod, toRosterView } from "./roster-support";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";

const publicationVersion = z.coerce.number().int().positive();

/** Publication of a period's working draft as immutable, versioned snapshots. */
@Injectable()
export class RosterPublicationsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    private readonly access: ShiftsAccessService,
    private readonly runner: ShiftsCommandRunner,
    private readonly staff: ShiftsStaffService,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  publish(
    periodId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = PublishRosterPeriodSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.publish,
      idempotencyKey: key,
      fingerprint: ["period.publish", periodId, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await requirePeriod(this.repo, auth.scope, periodId, tx);
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const { period } = await this.publishInTransaction(auth, current, tx, ctx.correlationId);
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
  }

  /**
   * Publishes `current` (already loaded and version-checked) inside the caller's Shifts
   * transaction: staff re-validation, immutable snapshot with its change summary, period pointer,
   * audit and the `shifts.roster.published` outbox event. SHIFT-04 reuses this entry point to
   * publish an approved claim/swap; callers own idempotency (the command runner or a ledger).
   */
  async publishInTransaction(
    actor: Pick<ShiftsAuthorization, "scope" | "userId">,
    current: RosterPeriod,
    tx: TransactionContext,
    correlationId?: string
  ): Promise<{ period: RosterPeriod; publication: RosterPublication }> {
    // Staff archived or removed since assignment cannot be published.
    await this.staff.assertAssignable(actor.scope, assignedStaffIds(current.shifts), tx);
    const { period, publication: snapshot } = publishRosterPeriod(current, {
      now: changeContext(this.clock).now,
      userId: actor.userId,
    });
    const previous =
      current.publishedVersion === null
        ? null
        : await this.repo.getPublication(actor.scope, current.id, current.publishedVersion, tx);
    const changeSummary = summarizeRosterChanges(previous, snapshot.shifts);
    const publication: RosterPublication = { ...snapshot, changeSummary };
    await this.repo.insertPublication(actor.scope, publication, tx);
    await this.repo.savePeriod(actor.scope, period, tx);
    const affected = affectedStaffIds(changeSummary);
    await recordShiftsAudit(
      this.audit,
      actor,
      {
        action: "shifts.roster.published",
        entityType: "RosterPeriod",
        entityId: period.id,
        metadata: {
          version: publication.version,
          previousVersion: changeSummary.previousVersion,
          sourceDraftVersion: publication.sourceDraftVersion,
          shiftCount: publication.shifts.length,
          affectedStaffCount: affected.length,
          changes: changeSummary.totals,
        },
      },
      tx
    );
    const payload: ShiftsRosterPublishedEvent = {
      workspaceId: actor.scope.workspaceId,
      periodId: period.id,
      version: publication.version,
      affectedStaffIds: affected,
    };
    await this.outbox.enqueue(
      {
        tenantId: actor.scope.tenantId,
        eventType: SHIFTS_ROSTER_PUBLISHED_EVENT,
        payload,
        correlationId,
      },
      tx
    );
    return { period, publication };
  }

  async list(periodId: string, ctx: UseCaseContext): Promise<RosterPublicationList> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    await requirePeriod(this.repo, auth.scope, periodId);
    const publications = await this.repo.listPublications(auth.scope, periodId);
    return {
      items: publications
        .map(({ shifts, ...rest }) => ({ ...rest, shiftCount: shifts.length }))
        .sort((first, second) => second.version - first.version),
    };
  }

  async detail(periodId: string, version: string, ctx: UseCaseContext): Promise<RosterPublication> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    const parsed = publicationVersion.safeParse(version);
    const publication = parsed.success
      ? await this.repo.getPublication(auth.scope, periodId, parsed.data)
      : null;
    if (!publication) {
      throw new NotFoundException("Roster publication not found");
    }
    return publication;
  }

  private readonly replayPeriod = async (
    auth: ShiftsAuthorization,
    reference: ShiftsResultReference,
    tx: TransactionContext
  ): Promise<RosterPeriodView> =>
    toRosterView(await requirePeriod(this.repo, auth.scope, reference.id, tx), auth);
}
