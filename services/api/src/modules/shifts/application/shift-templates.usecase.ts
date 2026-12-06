import { Inject, Injectable } from "@nestjs/common";
import {
  ArchiveShiftTemplateSchema,
  CreateShiftTemplateSchema,
  ListShiftTemplatesQuerySchema,
  UpdateShiftTemplateSchema,
  type ShiftTemplate,
  type ShiftTemplateList,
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
  archiveShiftTemplate,
  createShiftTemplate,
  updateShiftTemplate,
} from "../domain/shift-template";
import {
  RosterPermissionSets,
  ShiftsAccessService,
  type ShiftsAuthorization,
} from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import { changeContext, recordShiftsAudit, requireTemplate } from "./roster-support";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";

/** Reusable weekly shift templates (timezone-neutral civil times). */
@Injectable()
export class ShiftTemplatesUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    private readonly access: ShiftsAccessService,
    private readonly runner: ShiftsCommandRunner,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<ShiftTemplateList> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    const { archived } = ListShiftTemplatesQuerySchema.parse(query);
    const items = (await this.repo.listTemplates(auth.scope))
      .filter((template) =>
        archived === "all"
          ? true
          : archived === "archived"
            ? !!template.archivedAt
            : !template.archivedAt
      )
      .sort(
        (first, second) =>
          first.name.localeCompare(second.name) || first.id.localeCompare(second.id)
      );
    return { items, canManage: auth.access.canManage };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<ShiftTemplate> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    return requireTemplate(this.repo, auth.scope, id);
  }

  create(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<ShiftTemplate> {
    const input = CreateShiftTemplateSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["template.create", input],
      replay: this.replayTemplate,
      run: async (auth, tx) => {
        const template = createShiftTemplate(
          { name: input.name, entries: input.entries },
          changeContext(this.clock)
        );
        await this.repo.saveTemplate(auth.scope, template, tx);
        await this.record(auth, "shifts.template.created", template, tx);
        return { result: template, reference: { kind: "template", id: template.id } };
      },
    });
  }

  update(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<ShiftTemplate> {
    const input = UpdateShiftTemplateSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["template.update", id, input],
      replay: this.replayTemplate,
      run: async (auth, tx) => {
        const current = await requireTemplate(this.repo, auth.scope, id, tx);
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const template = updateShiftTemplate(
          current,
          { name: input.name, entries: input.entries },
          changeContext(this.clock)
        );
        await this.repo.saveTemplate(auth.scope, template, tx);
        await this.record(auth, "shifts.template.updated", template, tx);
        return { result: template, reference: { kind: "template", id } };
      },
    });
  }

  archive(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<ShiftTemplate> {
    const input = ArchiveShiftTemplateSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["template.archive", id, input],
      replay: this.replayTemplate,
      run: async (auth, tx) => {
        const current = await requireTemplate(this.repo, auth.scope, id, tx);
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const template = archiveShiftTemplate(current, changeContext(this.clock).now);
        await this.repo.saveTemplate(auth.scope, template, tx);
        await this.record(auth, "shifts.template.archived", template, tx);
        return { result: template, reference: { kind: "template", id } };
      },
    });
  }

  private record(
    auth: ShiftsAuthorization,
    action: string,
    template: ShiftTemplate,
    tx: TransactionContext
  ) {
    return recordShiftsAudit(
      this.audit,
      auth,
      {
        action,
        entityType: "ShiftTemplate",
        entityId: template.id,
        metadata: { version: template.version, entryCount: template.entries.length },
      },
      tx
    );
  }

  private readonly replayTemplate = async (
    auth: ShiftsAuthorization,
    reference: ShiftsResultReference,
    tx: TransactionContext
  ): Promise<ShiftTemplate> => requireTemplate(this.repo, auth.scope, reference.id, tx);
}
