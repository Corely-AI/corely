import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  CreateInitiativeSchema,
  INITIATIVES_LIMITS,
  InitiativeVersionCommandSchema,
  ListInitiativesQuerySchema,
  UpdateInitiativeSchema,
  type Initiative,
  type InitiativeHistory,
  type InitiativeList,
  type InitiativePerson,
  type InitiativeStaffOptions,
  type InitiativeView,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { StaffOperationsLookup } from "../../people/public";
import {
  archiveInitiative,
  compareInitiatives,
  completeInitiative,
  createInitiative,
  matchesInitiative,
  reopenInitiative,
  restoreInitiative,
  updateInitiative,
  type InitiativeChange,
  type InitiativeChangeContext,
  type InitiativeFields,
} from "../domain/initiative";
import { InitiativesRuleViolation } from "../domain/initiatives-rule-violation";
import {
  InitiativesAccessService,
  type InitiativesAuthorization,
} from "./initiatives-access.service";
import { InitiativesCommandRunner, staleVersion } from "./initiatives-command-runner";
import {
  INITIATIVES_REPOSITORY,
  type InitiativesRepositoryPort,
  type InitiativesScope,
} from "./ports/initiatives-repository.port";

const lifecycle = {
  complete: { action: "initiatives.initiative.completed", apply: completeInitiative },
  reopen: { action: "initiatives.initiative.reopened", apply: reopenInitiative },
  archive: { action: "initiatives.initiative.archived", apply: archiveInitiative },
  restore: { action: "initiatives.initiative.restored", apply: restoreInitiative },
} as const;
export type InitiativeLifecycleCommand = keyof typeof lifecycle;

export interface InitiativeChangeCommand {
  ctx: UseCaseContext;
  idempotencyKey: string | undefined;
  id: string;
  version: number;
  /** Audit action. */
  action: string;
  /** Command name and input; part of the replay fingerprint. */
  input: unknown;
  apply: (current: Initiative, context: InitiativeChangeContext) => InitiativeChange | null;
  also?: (auth: InitiativesAuthorization, tx: TransactionContext) => Promise<void>;
}

/** The initiative register. People owns staff profiles; only their ids are stored here. */
@Injectable()
export class InitiativesUseCase {
  constructor(
    @Inject(INITIATIVES_REPOSITORY) private readonly repo: InitiativesRepositoryPort,
    private readonly access: InitiativesAccessService,
    private readonly runner: InitiativesCommandRunner,
    private readonly staff: StaffOperationsLookup,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<InitiativeList> {
    const auth = await this.access.authorize(ctx, "read");
    const filter = ListInitiativesQuerySchema.parse(query);
    const { page, pageSize } = filter;
    const matches = (await this.repo.list(auth.scope))
      .filter((initiative) => auth.canRead(initiative) && matchesInitiative(initiative, filter))
      .sort(compareInitiatives);
    const person = await this.people(auth.scope);
    return {
      items: matches.slice((page - 1) * pageSize, page * pageSize).map((initiative) => ({
        id: initiative.id,
        version: initiative.version,
        name: initiative.name,
        status: initiative.status,
        startDate: initiative.startDate,
        targetDate: initiative.targetDate,
        updatedAt: initiative.updatedAt,
        archivedAt: initiative.archivedAt,
        owner: person(initiative.ownerStaffId),
        memberCount: initiative.memberStaffIds.length,
      })),
      page,
      pageSize,
      total: matches.length,
      access: { canManage: auth.canManage },
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<InitiativeView> {
    const auth = await this.access.authorize(ctx, "read");
    return this.view(auth, id);
  }

  async history(id: string, ctx: UseCaseContext): Promise<InitiativeHistory> {
    const auth = await this.access.authorize(ctx, "read");
    await this.require(auth, id);
    const items = (await this.repo.listHistory(auth.scope, id)).reverse();
    const mentioned = new Set(
      items.flatMap((entry) => [
        ...entry.membersAdded,
        ...entry.membersRemoved,
        ...entry.changes
          .filter((change) => change.field === "ownerStaffId")
          .flatMap((change) => [change.from, change.to])
          .filter((value): value is string => value !== null),
      ])
    );
    return { items, people: [...mentioned].map(await this.people(auth.scope)) };
  }

  async staffOptions(ctx: UseCaseContext): Promise<InitiativeStaffOptions> {
    const { scope } = await this.access.authorize(ctx, "manage");
    return {
      items: (await this.staff.list(scope))
        .filter((profile) => !profile.archivedAt)
        .map(({ id, displayName }) => ({ staffId: id, displayName }))
        .sort(
          (a, b) => a.displayName.localeCompare(b.displayName) || a.staffId.localeCompare(b.staffId)
        ),
    };
  }

  create(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<InitiativeView> {
    const fields = CreateInitiativeSchema.parse(body) as InitiativeFields;
    return this.runner.execute({
      ctx,
      idempotencyKey: key,
      fingerprint: ["initiative.create", fields],
      result: this.view,
      run: async (auth, tx) => {
        if ((await this.repo.count(auth.scope, tx)) >= INITIATIVES_LIMITS.initiativesPerWorkspace) {
          throw new InitiativesRuleViolation(
            "INITIATIVE_LIMIT_EXCEEDED",
            `A workspace holds at most ${INITIATIVES_LIMITS.initiativesPerWorkspace} initiatives`
          );
        }
        await this.assertStaffActive(
          auth.scope,
          [fields.ownerStaffId, ...fields.memberStaffIds],
          tx
        );
        const change = createInitiative(fields, this.context(auth));
        return this.commit(auth, "initiatives.initiative.created", change, tx);
      },
    });
  }

  update(
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version, ...input } = UpdateInitiativeSchema.parse(body);
    const fields = input as InitiativeFields;
    return this.runner.execute({
      ctx,
      idempotencyKey: key,
      fingerprint: ["initiative.update", id, version, fields],
      result: this.view,
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth, id, version, tx);
        // People who left keep their place in the record; only new choices must be active. A
        // member who becomes the owner is a new choice.
        const known = new Set([current.ownerStaffId, ...current.memberStaffIds]);
        const chosen = fields.memberStaffIds.filter((staffId) => !known.has(staffId));
        if (fields.ownerStaffId !== current.ownerStaffId) {
          chosen.push(fields.ownerStaffId);
        }
        await this.assertStaffActive(auth.scope, chosen, tx);
        const change = updateInitiative(current, fields, this.context(auth));
        return change ? this.commit(auth, "initiatives.initiative.updated", change, tx) : id;
      },
    });
  }

  /** Completing, reopening, archiving and restoring keep the record and its history. */
  transition(
    command: InitiativeLifecycleCommand,
    id: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeView> {
    const { version } = InitiativeVersionCommandSchema.parse(body);
    const { action, apply } = lifecycle[command];
    return this.change({
      ctx,
      idempotencyKey: key,
      id,
      version,
      action,
      input: [`initiative.${command}`],
      apply,
    });
  }

  /**
   * Applies one domain change to an initiative at the expected version. `apply` returns `null` for
   * no change; `also` runs in the same transaction after the record was saved.
   */
  change(command: InitiativeChangeCommand): Promise<InitiativeView> {
    const { ctx, idempotencyKey, id, version, action } = command;
    return this.runner.execute({
      ctx,
      idempotencyKey,
      fingerprint: [command.input, id, version],
      result: this.view,
      run: async (auth, tx) => {
        const current = await this.requireVersion(auth, id, version, tx);
        const change = command.apply(current, this.context(auth));
        if (change) {
          await this.commit(auth, action, change, tx);
          await command.also?.(auth, tx);
        }
        return id;
      },
    });
  }

  private context(auth: InitiativesAuthorization): InitiativeChangeContext {
    return { now: this.clock.now().toISOString(), actorUserId: auth.userId, newId: randomUUID };
  }

  /** Checked under the People lock, so a profile cannot be archived in between. */
  private async assertStaffActive(
    scope: InitiativesScope,
    staffIds: string[],
    tx: TransactionContext
  ) {
    if (!staffIds.length) {
      return;
    }
    await this.staff.lock(scope, tx);
    const active = new Set(
      (await this.staff.list(scope, tx)).filter((p) => !p.archivedAt).map((p) => p.id)
    );
    if (!staffIds.every((id) => active.has(id))) {
      throw new InitiativesRuleViolation(
        "STAFF_UNAVAILABLE",
        "The owner and members must be active staff of this workspace"
      );
    }
  }

  /** Record, history entry and audit row in the caller's transaction. */
  private async commit(
    auth: InitiativesAuthorization,
    action: string,
    { initiative, history }: InitiativeChange,
    tx: TransactionContext
  ): Promise<string> {
    await this.repo.save(auth.scope, initiative, tx);
    await this.repo.appendHistory(auth.scope, history, tx);
    // Audit rows carry references and changed field names only, never free-text values.
    await this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.userId,
        action,
        entityType: "Initiative",
        entityId: initiative.id,
        metadata: {
          workspaceId: auth.scope.workspaceId,
          version: initiative.version,
          changedFields: [
            ...history.changes.map((change) => change.field),
            ...(history.membersAdded.length || history.membersRemoved.length
              ? ["memberStaffIds"]
              : []),
          ],
          ...(history.milestone ? { milestoneId: history.milestone.id } : {}),
        },
      },
      tx
    );
    return initiative.id;
  }

  /** Missing, foreign and unreadable initiatives give the same answer. */
  async require(auth: InitiativesAuthorization, id: string, tx?: TransactionContext) {
    const initiative = await this.repo.get(auth.scope, id, tx);
    if (!initiative || !auth.canRead(initiative)) {
      throw new NotFoundException("Initiative not found");
    }
    return initiative;
  }

  private async requireVersion(
    auth: InitiativesAuthorization,
    id: string,
    version: number,
    tx: TransactionContext
  ): Promise<Initiative> {
    const initiative = await this.require(auth, id, tx);
    if (initiative.version !== version) {
      throw staleVersion();
    }
    return initiative;
  }

  private async people(scope: InitiativesScope, tx?: TransactionContext) {
    const profiles = new Map((await this.staff.list(scope, tx)).map((p) => [p.id, p]));
    return (staffId: string): InitiativePerson => {
      const profile = profiles.get(staffId);
      return {
        staffId,
        displayName: profile?.displayName ?? null,
        archived: !profile || profile.archivedAt !== null,
      };
    };
  }

  private readonly view = async (
    auth: InitiativesAuthorization,
    id: string,
    tx?: TransactionContext
  ): Promise<InitiativeView> => {
    const initiative = await this.require(auth, id, tx);
    const person = await this.people(auth.scope, tx);
    return {
      ...initiative,
      owner: person(initiative.ownerStaffId),
      members: initiative.memberStaffIds.map(person),
      access: { canManage: auth.canManage },
    };
  };
}
