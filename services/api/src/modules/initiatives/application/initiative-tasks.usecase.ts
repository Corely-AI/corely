import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  CreateMilestoneTaskSchema,
  INITIATIVES_LIMITS,
  LinkMilestoneTaskSchema,
  type CreateMilestoneTask,
  type InitiativeTasks,
  type MilestoneTaskLink,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { assertOpen } from "../domain/initiative";
import { InitiativesRuleViolation } from "../domain/initiatives-rule-violation";
import { milestoneProgress } from "../domain/milestone-progress";
import { requireMilestone } from "../domain/milestones";
import {
  InitiativesAccessService,
  type InitiativesAuthorization,
} from "./initiatives-access.service";
import { InitiativesCommandRunner } from "./initiatives-command-runner";
import { InitiativesUseCase } from "./initiatives.usecase";
import {
  INITIATIVES_REPOSITORY,
  type InitiativesRepositoryPort,
} from "./ports/initiatives-repository.port";
import { MILESTONE_TASKS, type MilestoneTasksPort } from "./ports/milestone-tasks.port";

/**
 * Employee tasks linked to milestones. Only references are stored; every task shown here comes
 * from Tasks at request time, under the reader's own task permissions.
 */
@Injectable()
export class InitiativeTasksUseCase {
  constructor(
    private readonly initiatives: InitiativesUseCase,
    private readonly access: InitiativesAccessService,
    private readonly runner: InitiativesCommandRunner,
    @Inject(INITIATIVES_REPOSITORY) private readonly repo: InitiativesRepositoryPort,
    @Inject(MILESTONE_TASKS) private readonly tasks: MilestoneTasksPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(initiativeId: string, ctx: UseCaseContext): Promise<InitiativeTasks> {
    return this.view(ctx)(await this.access.authorize(ctx, "read"), initiativeId);
  }

  /** Creates the task in Tasks and links it, in one transaction. */
  create(
    initiativeId: string,
    milestoneId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeTasks> {
    const task = CreateMilestoneTaskSchema.parse(body) as CreateMilestoneTask;
    return this.runner.execute({
      ctx,
      idempotencyKey: key,
      fingerprint: ["milestone.task.create", initiativeId, milestoneId, task],
      result: this.view(ctx),
      run: async (auth, tx) => {
        await this.requireLinkable(auth, initiativeId, milestoneId, tx);
        if (!(await this.tasks.access(ctx, tx))?.canCreate) {
          throw new InitiativesRuleViolation(
            "TASK_CREATION_DENIED",
            "Creating tasks needs the permission to manage tasks"
          );
        }
        const taskId = await this.tasks.create(
          {
            task,
            initiativeId,
            milestoneId,
            // Kept apart from keys the same user sends to Tasks directly.
            idempotencyKey: createHash("sha256").update(`milestone-task:${key}`).digest("hex"),
          },
          ctx,
          tx
        );
        return this.link(auth, { initiativeId, milestoneId, taskId }, "created", tx);
      },
    });
  }

  /** Links a task the caller may see. Missing and unreadable tasks give the same answer. */
  linkExisting(
    initiativeId: string,
    milestoneId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeTasks> {
    const { taskId } = LinkMilestoneTaskSchema.parse(body);
    return this.runner.execute({
      ctx,
      idempotencyKey: key,
      fingerprint: ["milestone.task.link", initiativeId, milestoneId, taskId],
      result: this.view(ctx),
      run: async (auth, tx) => {
        const links = await this.requireLinkable(auth, initiativeId, milestoneId, tx);
        await this.requireVisible(taskId, ctx, tx);
        if (links.some((link) => link.taskId === taskId)) {
          throw new InitiativesRuleViolation(
            "TASK_ALREADY_LINKED",
            "This task is already linked to this initiative"
          );
        }
        return this.link(auth, { initiativeId, milestoneId, taskId }, "linked", tx);
      },
    });
  }

  /** Removes the link only; the task is not touched. */
  unlink(
    initiativeId: string,
    taskId: string,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<InitiativeTasks> {
    return this.runner.execute({
      ctx,
      idempotencyKey: key,
      fingerprint: ["milestone.task.unlink", initiativeId, taskId],
      result: this.view(ctx),
      run: async (auth, tx) => {
        assertOpen(await this.initiatives.require(auth, initiativeId, tx));
        await this.requireVisible(taskId, ctx, tx);
        const links = await this.repo.listTaskLinks(auth.scope, initiativeId, tx);
        const link = links.find((entry) => entry.taskId === taskId);
        if (link) {
          await this.repo.removeTaskLinks(auth.scope, [link], tx);
          await this.recordAudit(auth, link, "unlinked", tx);
        }
        return initiativeId;
      },
    });
  }

  private readonly view =
    (ctx: UseCaseContext) =>
    async (
      auth: InitiativesAuthorization,
      initiativeId: string,
      tx?: TransactionContext
    ): Promise<InitiativeTasks> => {
      const initiative = await this.initiatives.require(auth, initiativeId, tx);
      const links = await this.repo.listTaskLinks(auth.scope, initiativeId, tx);
      const tasksAccess = await this.tasks.access(ctx, tx);
      const visible = await this.tasks.visible(
        links.map((link) => link.taskId),
        ctx,
        tx
      );
      const byId = new Map((visible?.tasks ?? []).map((task) => [task.id, task]));
      const hidden = new Map<string, number>();
      const items: InitiativeTasks["items"] = [];
      for (const { milestoneId, taskId } of links) {
        const task = byId.get(taskId);
        if (!task) {
          hidden.set(milestoneId, (hidden.get(milestoneId) ?? 0) + 1);
          continue;
        }
        const { id, title, status, dueAt, overdue, ownerName, ownerArchived } = task;
        items.push({ id, milestoneId, title, status, dueAt, overdue, ownerName, ownerArchived });
      }
      const editable =
        auth.canManage && !initiative.archivedAt && initiative.status !== "COMPLETED";
      return {
        available: visible !== null,
        timezone: visible?.timezone ?? (await this.tasks.timezone(auth.scope)),
        items,
        progress: milestoneProgress(
          initiative.milestones.map(({ id }) => id),
          items
        ),
        hidden: [...hidden].map(([milestoneId, count]) => ({ milestoneId, count })),
        access: {
          canCreate: editable && Boolean(tasksAccess?.canCreate),
          canLink: editable && tasksAccess !== null,
        },
      };
    };

  /** An open initiative with this milestone and room for another link; returns its links. */
  private async requireLinkable(
    auth: InitiativesAuthorization,
    initiativeId: string,
    milestoneId: string,
    tx: TransactionContext
  ) {
    requireMilestone(await this.initiatives.require(auth, initiativeId, tx), milestoneId);
    const links = await this.repo.listTaskLinks(auth.scope, initiativeId, tx);
    if (links.length >= INITIATIVES_LIMITS.tasksPerInitiative) {
      throw new InitiativesRuleViolation(
        "TASK_LINK_LIMIT_EXCEEDED",
        `An initiative has at most ${INITIATIVES_LIMITS.tasksPerInitiative} linked tasks`
      );
    }
    return links;
  }

  private async requireVisible(taskId: string, ctx: UseCaseContext, tx: TransactionContext) {
    if (!(await this.tasks.visible([taskId], ctx, tx))?.tasks.length) {
      throw new InitiativesRuleViolation(
        "TASK_UNAVAILABLE",
        "This task does not exist or you may not see it"
      );
    }
  }

  private async link(
    auth: InitiativesAuthorization,
    target: Pick<MilestoneTaskLink, "initiativeId" | "milestoneId" | "taskId">,
    action: "created" | "linked",
    tx: TransactionContext
  ): Promise<string> {
    const link = {
      ...target,
      linkedAt: this.clock.now().toISOString(),
      linkedByUserId: auth.userId,
    };
    await this.repo.addTaskLink(auth.scope, link, tx);
    await this.recordAudit(auth, link, action, tx);
    return target.initiativeId;
  }

  private recordAudit(
    auth: InitiativesAuthorization,
    { initiativeId, milestoneId, taskId }: MilestoneTaskLink,
    action: "created" | "linked" | "unlinked",
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.userId,
        action: `initiatives.task.${action}`,
        entityType: "Initiative",
        entityId: initiativeId,
        metadata: { workspaceId: auth.scope.workspaceId, milestoneId, taskId },
      },
      tx
    );
  }
}
