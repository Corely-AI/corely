import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  PublishRosterPeriodSchema,
  SHIFTS_ROSTER_PUBLISHED_EVENT,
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
        // Staff archived or removed since assignment cannot be published.
        await this.staff.assertAssignable(auth.scope, assignedStaffIds(current.shifts), tx);
        const { period, publication } = publishRosterPeriod(current, {
          now: changeContext(this.clock).now,
          userId: auth.userId,
        });
        await this.repo.insertPublication(auth.scope, publication, tx);
        await this.repo.savePeriod(auth.scope, period, tx);
        await recordShiftsAudit(
          this.audit,
          auth,
          {
            action: "shifts.roster.published",
            entityType: "RosterPeriod",
            entityId: period.id,
            metadata: {
              version: publication.version,
              sourceDraftVersion: publication.sourceDraftVersion,
              shiftCount: publication.shifts.length,
            },
          },
          tx
        );
        const payload: ShiftsRosterPublishedEvent = {
          workspaceId: auth.scope.workspaceId,
          periodId: period.id,
          version: publication.version,
        };
        await this.outbox.enqueue(
          {
            tenantId: auth.scope.tenantId,
            eventType: SHIFTS_ROSTER_PUBLISHED_EVENT,
            payload,
            correlationId: ctx.correlationId,
          },
          tx
        );
        return { result: toRosterView(period, auth), reference: { kind: "period", id: periodId } };
      },
    });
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
