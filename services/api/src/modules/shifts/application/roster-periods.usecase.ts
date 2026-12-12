import { Inject, Injectable } from "@nestjs/common";
import {
  ArchiveRosterPeriodSchema,
  CreateRosterPeriodSchema,
  ListRosterPeriodsQuerySchema,
  RenameRosterPeriodSchema,
  type RosterPeriodList,
  type RosterPeriodView,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  archiveRosterPeriod,
  createRosterPeriod,
  renameRosterPeriod,
} from "../domain/roster-period";
import {
  RosterPermissionSets,
  ShiftsAccessService,
  type ShiftsAuthorization,
} from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import {
  changeContext,
  recordShiftsAudit,
  requirePeriod,
  toRosterSummary,
  toRosterView,
} from "./roster-support";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";

/** Roster period aggregate: list/detail and period-level commands. */
@Injectable()
export class RosterPeriodsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    private readonly access: ShiftsAccessService,
    private readonly runner: ShiftsCommandRunner,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<RosterPeriodList> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    const { status, page, pageSize } = ListRosterPeriodsQuerySchema.parse(query);
    const periods = (await this.repo.listPeriods(auth.scope))
      .filter((period) =>
        status === "ALL"
          ? true
          : status === "ACTIVE"
            ? period.status !== "ARCHIVED"
            : period.status === status
      )
      .sort(
        (first, second) =>
          second.startDate.localeCompare(first.startDate) ||
          second.createdAt.localeCompare(first.createdAt) ||
          first.id.localeCompare(second.id)
      );
    return {
      items: periods.slice((page - 1) * pageSize, page * pageSize).map(toRosterSummary),
      total: periods.length,
      page,
      pageSize,
      access: auth.access,
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<RosterPeriodView> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    return toRosterView(await requirePeriod(this.repo, auth.scope, id), auth);
  }

  create(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<RosterPeriodView> {
    const input = CreateRosterPeriodSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["period.create", input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const period = createRosterPeriod(input, changeContext(this.clock));
        await this.repo.savePeriod(auth.scope, period, tx);
        await recordShiftsAudit(
          this.audit,
          auth,
          {
            action: "shifts.period.created",
            entityType: "RosterPeriod",
            entityId: period.id,
            metadata: {
              version: period.version,
              timezone: period.timezone,
              startDate: period.startDate,
              endDate: period.endDate,
            },
          },
          tx
        );
        return { result: toRosterView(period, auth), reference: { kind: "period", id: period.id } };
      },
    });
  }

  rename(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = RenameRosterPeriodSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["period.rename", id, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await requirePeriod(this.repo, auth.scope, id, tx);
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const period = renameRosterPeriod(current, input.name, changeContext(this.clock).now);
        await this.repo.savePeriod(auth.scope, period, tx);
        await recordShiftsAudit(
          this.audit,
          auth,
          {
            action: "shifts.period.renamed",
            entityType: "RosterPeriod",
            entityId: id,
            metadata: { version: period.version },
          },
          tx
        );
        return { result: toRosterView(period, auth), reference: { kind: "period", id } };
      },
    });
  }

  archive(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<RosterPeriodView> {
    const input = ArchiveRosterPeriodSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["period.archive", id, input],
      replay: this.replayPeriod,
      run: async (auth, tx) => {
        const current = await requirePeriod(this.repo, auth.scope, id, tx);
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const period = archiveRosterPeriod(current, changeContext(this.clock).now);
        await this.repo.savePeriod(auth.scope, period, tx);
        await recordShiftsAudit(
          this.audit,
          auth,
          {
            action: "shifts.period.archived",
            entityType: "RosterPeriod",
            entityId: id,
            metadata: { version: period.version, publishedVersion: period.publishedVersion },
          },
          tx
        );
        return { result: toRosterView(period, auth), reference: { kind: "period", id } };
      },
    });
  }

  private readonly replayPeriod = async (
    auth: ShiftsAuthorization,
    reference: ShiftsResultReference,
    tx: TransactionContext
  ): Promise<RosterPeriodView> =>
    toRosterView(await requirePeriod(this.repo, auth.scope, reference.id, tx), auth);
}
