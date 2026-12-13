import { HttpException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  AssetsPermissions,
  CancelReminderSchema,
  CreateReminderSchema,
  EquipmentReminderEvent,
  EquipmentReminderEventSchema,
  ExportFollowUpsQuerySchema,
  ListFollowUpsQuerySchema,
  type CustodyAssignment,
  type EquipmentReminder,
  type FollowUpItem,
  type FollowUpKind,
  type FollowUpList,
  type ReminderResult,
  type ReturnChecklist,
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
import { StaffOperationsLookup, type OperationalStaff } from "../../people/public";
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import {
  compareDueDates,
  dueDateSource,
  dueDatesOf,
  isInWindow,
  isOpenReminder,
  reminderKey,
  reminderTaskTitle,
  utcDate,
  type DueDate,
} from "../domain/follow-up";
import {
  AssetsAccessService,
  CustodyPermissionSets,
  EquipmentPermissionSets,
  type AssetsAuthorization,
} from "./assets-access.service";
import { AssetsCommandRunner, staleVersion, toHttpError } from "./assets-command-runner";
import {
  ASSETS_REPOSITORY,
  type AssetsRepositoryPort,
  type AssetsResultReference,
  type AssetsScope,
} from "./ports/assets-repository.port";
import { custodianOf, equipmentSummary } from "./custody-view";
import { followUpCsv } from "./follow-up-csv";
import {
  FOLLOW_UP_REPOSITORY,
  type FollowUpRepositoryPort,
} from "./ports/follow-up-repository.port";
import { FOLLOW_UP_TASKS, type FollowUpTasksPort } from "./ports/follow-up-tasks.port";

/** A reminder for a later day is delivered from this time (UTC). */
const REMINDER_TIME = "T06:00:00.000Z";
/** Both kinds choose a staff member, so both need custody access; a warranty also needs manage. */
const managePermissions = (kind: FollowUpKind) =>
  kind === "RETURN"
    ? CustodyPermissionSets.manage
    : [...CustodyPermissionSets.manage, AssetsPermissions.equipmentManage];

/**
 * Due returns and warranties, derived from custody and equipment records on every read.
 * Reminders create one linked task in Tasks; nothing here changes custody or a financial value.
 */
@Injectable()
export class EquipmentFollowUpUseCase {
  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepositoryPort,
    @Inject(FOLLOW_UP_REPOSITORY) private readonly followUps: FollowUpRepositoryPort,
    private readonly access: AssetsAccessService,
    private readonly runner: AssetsCommandRunner,
    private readonly staff: StaffOperationsLookup,
    @Inject(FOLLOW_UP_TASKS) private readonly tasks: FollowUpTasksPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<FollowUpList> {
    const { page = 1, pageSize = 25, ...filter } = ListFollowUpsQuerySchema.parse(query);
    const { auth, due, today } = await this.select(filter, ctx);
    const canUseTasks = await this.tasks.canRead(ctx);
    return {
      items: await this.project(
        auth,
        due.slice((page - 1) * pageSize, page * pageSize),
        today,
        ctx,
        canUseTasks
      ),
      page,
      pageSize,
      total: due.length,
      asOf: today,
      access: { canReadCustody: auth.access.canReadCustody, canUseTasks },
    };
  }

  /** The whole filtered list, with the same authorization and the source of every date. */
  async exportCsv(query: unknown, ctx: UseCaseContext): Promise<{ fileName: string; csv: string }> {
    const { auth, due, today } = await this.select(ExportFollowUpsQuerySchema.parse(query), ctx);
    const items = await this.project(auth, due, today, ctx, false);
    await this.audit.log({
      tenantId: auth.scope.tenantId,
      userId: auth.userId,
      action: "assets.follow-ups.exported",
      entityType: "EquipmentFollowUps",
      entityId: auth.scope.workspaceId,
      metadata: { workspaceId: auth.scope.workspaceId, rows: items.length, asOf: today },
    });
    return {
      fileName: `equipment-follow-ups-${today}.csv`,
      csv: followUpCsv(items),
    };
  }

  /**
   * Creates the linked task now, or schedules it. Asking again for the same item, record and
   * date returns the first reminder, whoever asks and whatever key they use.
   */
  remind(equipmentId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = CreateReminderSchema.parse(body);
    const { kind, sourceId, dueDate } = input;
    const id = reminderKey({ equipmentId, kind, sourceId, dueDate });
    return this.runner.execute<ReminderResult>({
      ctx,
      permissions: managePermissions(input.kind),
      idempotencyKey: key,
      fingerprint: ["follow-up.remind", equipmentId, input],
      replay: (auth, _reference, tx) => this.result(auth, id, ctx, tx),
      run: async (auth, tx) => {
        const reference: AssetsResultReference = { kind: "equipment", id: equipmentId };
        if (!(await this.currentDueDate(auth.scope, equipmentId, input, tx))) {
          throw new AssetsRuleViolation(
            "DUE_DATE_CHANGED",
            "This date changed or the item was returned. Reload the list before trying again."
          );
        }
        const previous = await this.followUps.getReminder(auth.scope, id, tx);
        if (isOpenReminder(previous)) {
          return { result: await this.result(auth, id, ctx, tx), reference };
        }
        if (!(await this.tasks.canCreate(ctx, tx))) {
          throw new AssetsRuleViolation(
            "TASKS_UNAVAILABLE",
            "Creating a follow-up task needs the Tasks app and task management access"
          );
        }
        const now = this.clock.now();
        const createNow = input.remindOn <= utcDate(now);
        // Tasks locks People after locking Tasks. Only scheduling needs its own People lock.
        if (!createNow) {
          await this.staff.lock(auth.scope, tx);
        }
        await this.requireOwner(auth.scope, input.ownerStaffId, tx);
        const scheduled: EquipmentReminder = {
          key: id,
          version: (previous?.version ?? 0) + 1,
          equipmentId,
          kind: input.kind,
          sourceId: input.sourceId,
          dueDate: input.dueDate,
          remindOn: input.remindOn,
          ownerStaffId: input.ownerStaffId,
          language: input.language ?? "en",
          status: "SCHEDULED",
          taskId: null,
          createdByUserId: auth.userId,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        };
        if (createNow) {
          const taskId = await this.createTask(scheduled, ctx, tx);
          await this.save(
            auth,
            { ...scheduled, status: "TASK_CREATED", taskId },
            "task-created",
            tx
          );
        } else {
          await this.save(auth, scheduled, "scheduled", tx);
          await this.outbox.enqueue(
            {
              eventType: EquipmentReminderEvent,
              tenantId: auth.scope.tenantId,
              payload: {
                workspaceId: auth.scope.workspaceId,
                reminderKey: id,
                version: scheduled.version,
              },
              correlationId: ctx.correlationId,
              availableAt: new Date(`${input.remindOn}${REMINDER_TIME}`),
            },
            tx
          );
        }
        return { result: await this.result(auth, id, ctx, tx), reference };
      },
    });
  }

  /** Stops a reminder that has not created its task yet. */
  cancel(equipmentId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = CancelReminderSchema.parse(body);
    const { kind, sourceId, dueDate } = input;
    const id = reminderKey({ equipmentId, kind, sourceId, dueDate });
    return this.runner.execute<ReminderResult>({
      ctx,
      permissions: managePermissions(input.kind),
      idempotencyKey: key,
      fingerprint: ["follow-up.cancel", equipmentId, input],
      replay: (auth, _reference, tx) => this.result(auth, id, ctx, tx),
      run: async (auth, tx) => {
        const reminder = await this.followUps.getReminder(auth.scope, id, tx);
        if (!reminder) {
          throw new NotFoundException("Reminder not found");
        }
        if (reminder.version !== input.version || reminder.status !== "SCHEDULED") {
          throw staleVersion();
        }
        await this.save(auth, this.next(reminder, "CANCELLED"), "cancelled", tx);
        return {
          result: await this.result(auth, id, ctx, tx),
          reference: { kind: "equipment", id: equipmentId },
        };
      },
    });
  }

  /**
   * Delivers a scheduled reminder on behalf of the person who created it. Their access, the date
   * and the owner are checked again; a repeated delivery finds the reminder already handled.
   */
  async deliver(tenantId: string, raw: unknown): Promise<void> {
    const { workspaceId, reminderKey: id, version } = EquipmentReminderEventSchema.parse(raw);
    const scope = { tenantId, workspaceId };
    await this.repo.transaction(scope, async (tx) => {
      const reminder = await this.followUps.getReminder(scope, id, tx);
      if (reminder?.status !== "SCHEDULED" || reminder.version !== version) {
        return;
      }
      const actor = { scope, userId: reminder.createdByUserId };
      if (!(await this.currentDueDate(scope, reminder.equipmentId, reminder, tx))) {
        return this.save(actor, this.next(reminder, "OUTDATED"), "outdated", tx);
      }
      const ctx: UseCaseContext = { ...scope, userId: reminder.createdByUserId };
      let taskId: string;
      try {
        await this.access.authorize(ctx, managePermissions(reminder.kind), tx);
        await this.requireOwner(scope, reminder.ownerStaffId, tx);
        taskId = await this.createTask(reminder, ctx, tx);
      } catch (error) {
        const refused = toHttpError(error);
        if (refused instanceof HttpException && refused.getStatus() < 500) {
          return this.save(actor, this.next(reminder, "BLOCKED"), "blocked", tx);
        }
        throw error;
      }
      await this.save(
        actor,
        { ...this.next(reminder, "TASK_CREATED"), taskId },
        "task-created",
        tx
      );
    });
  }

  /** Prepares the steps for taking an item back. Reads only. */
  async returnChecklist(equipmentId: string, ctx: UseCaseContext): Promise<ReturnChecklist> {
    const { scope } = await this.access.authorize(ctx, CustodyPermissionSets.read);
    const [equipment, assignments] = await Promise.all([
      this.repo.getEquipment(scope, equipmentId),
      this.repo.listAssignments(scope, equipmentId),
    ]);
    if (!equipment) {
      throw new NotFoundException("Equipment not found");
    }
    const current = assignments.find((assignment) => assignment.status === "ACTIVE");
    if (!current) {
      throw toHttpError(
        new AssetsRuleViolation("NOT_IN_CUSTODY", "Nobody holds this equipment, so nothing is due")
      );
    }
    const custodian = custodianOf(current, await this.staff.get(scope, current.staffId));
    const path = `/equipment/${equipment.id}`;
    return {
      equipment: equipmentSummary(equipment),
      custodian,
      assignedAt: current.assignedAt,
      expectedReturnDate: current.expectedReturnDate,
      steps: [
        ...(custodian.departed ? [{ code: "ARRANGE_WITH_DEPARTED" as const }] : []),
        {
          code: "CHECK_IDENTIFIERS",
          assetTag: equipment.assetTag,
          serialNumber: equipment.serialNumber,
        },
        { code: "COMPARE_CONDITION", conditionAtHandover: current.conditionAtHandover },
        ...(current.note ? [{ code: "CHECK_HANDOVER_NOTE" as const, note: current.note }] : []),
        { code: "RECORD_RETURN" },
      ],
      sources: [
        { type: "equipment", recordId: equipment.id, version: equipment.version, path },
        { type: "custody-assignment", recordId: current.id, version: current.version, path },
      ],
      preparedAt: this.clock.now().toISOString(),
    };
  }

  private async select(
    { kind, withinDays = 30 }: { kind?: FollowUpKind; withinDays?: number },
    ctx: UseCaseContext
  ) {
    const auth = await this.access.authorize(
      ctx,
      kind === "RETURN" ? CustodyPermissionSets.read : EquipmentPermissionSets.read
    );
    const today = utcDate(this.clock.now());
    const [equipment, assignments] = await Promise.all([
      this.repo.listEquipment(auth.scope),
      // Without the custody permission the list covers warranties only.
      auth.access.canReadCustody ? this.repo.listAssignments(auth.scope) : [],
    ]);
    const byItem = new Map<string, CustodyAssignment[]>();
    for (const assignment of assignments) {
      const list = byItem.get(assignment.equipmentId);
      if (list) {
        list.push(assignment);
      } else {
        byItem.set(assignment.equipmentId, [assignment]);
      }
    }
    const due = equipment
      .flatMap((item) => dueDatesOf(item, byItem.get(item.id) ?? []))
      .filter((item) => (!kind || item.kind === kind) && isInWindow(item, today, withinDays))
      .sort(compareDueDates);
    return { auth, due, today };
  }

  private async project(
    auth: AssetsAuthorization,
    due: DueDate[],
    today: string,
    ctx: UseCaseContext,
    canReadTasks: boolean
  ): Promise<FollowUpItem[]> {
    const noStaff: OperationalStaff[] = [];
    const [reminders, staff, canCreateTasks] = await Promise.all([
      this.followUps.listReminders(auth.scope),
      auth.access.canReadCustody ? this.staff.list(auth.scope) : noStaff,
      canReadTasks ? this.tasks.canCreate(ctx) : false,
    ]);
    const byKey = new Map(reminders.map((reminder) => [reminder.key, reminder]));
    const directory = new Map(staff.map((profile) => [profile.id, profile]));
    const items: FollowUpItem[] = [];
    for (const item of due) {
      const reminder = byKey.get(reminderKey({ ...item, equipmentId: item.equipment.id }));
      const canManage =
        auth.access.canManageCustody && (item.kind === "RETURN" || auth.access.canManage);
      const history =
        item.kind === "WARRANTY" ? await this.repo.listHistory(auth.scope, item.sourceId) : [];
      const taskId = canReadTasks && reminder ? await this.visibleTaskId(reminder, ctx) : null;
      items.push({
        kind: item.kind,
        equipment: equipmentSummary(item.equipment),
        dueDate: item.dueDate,
        overdue: item.dueDate < today,
        source: dueDateSource(item, history),
        custodian: item.assignment
          ? custodianOf(item.assignment, directory.get(item.assignment.staffId))
          : null,
        reminder: reminder ? reminderView(reminder, taskId) : null,
        canRemind: canCreateTasks && canManage && !isOpenReminder(reminder),
        canCancel: canManage && reminder?.status === "SCHEDULED",
      });
    }
    return items;
  }

  private async currentDueDate(
    scope: AssetsScope,
    equipmentId: string,
    expected: Pick<EquipmentReminder, "kind" | "sourceId" | "dueDate">,
    tx: TransactionContext
  ): Promise<DueDate | undefined> {
    const equipment = await this.repo.getEquipment(scope, equipmentId, tx);
    if (!equipment) {
      return undefined;
    }
    return dueDatesOf(equipment, await this.repo.listAssignments(scope, equipmentId, tx)).find(
      (due) =>
        due.kind === expected.kind &&
        due.sourceId === expected.sourceId &&
        due.dueDate === expected.dueDate
    );
  }

  private async requireOwner(scope: AssetsScope, staffId: string, tx: TransactionContext) {
    const owner = await this.staff.get(scope, staffId, tx);
    if (!owner || owner.archivedAt) {
      throw new AssetsRuleViolation(
        "CUSTODIAN_UNAVAILABLE",
        "Choose an active staff member of this workspace"
      );
    }
  }

  private createTask(reminder: EquipmentReminder, ctx: UseCaseContext, tx: TransactionContext) {
    return this.tasks.create(
      {
        equipmentId: reminder.equipmentId,
        title: reminderTaskTitle(reminder),
        ownerStaffId: reminder.ownerStaffId,
        dueDate: reminder.dueDate,
        idempotencyKey: `asset-${reminder.key.replaceAll(":", "-")}-${reminder.version}`,
      },
      ctx,
      tx
    );
  }

  private next(
    reminder: EquipmentReminder,
    status: EquipmentReminder["status"]
  ): EquipmentReminder {
    return {
      ...reminder,
      status,
      version: reminder.version + 1,
      updatedAt: this.clock.now().toISOString(),
    };
  }

  private async save(
    actor: { scope: AssetsScope; userId: string },
    reminder: EquipmentReminder,
    action: string,
    tx: TransactionContext
  ): Promise<void> {
    await this.followUps.saveReminder(actor.scope, reminder, tx);
    await this.audit.log(
      {
        tenantId: actor.scope.tenantId,
        userId: actor.userId,
        action: `assets.reminder.${action}`,
        entityType: "EquipmentReminder",
        entityId: reminder.key,
        metadata: {
          workspaceId: actor.scope.workspaceId,
          equipmentId: reminder.equipmentId,
          version: reminder.version,
          ...(reminder.taskId ? { taskId: reminder.taskId } : {}),
        },
      },
      tx
    );
  }

  private async result(
    auth: AssetsAuthorization,
    key: string,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<ReminderResult> {
    const reminder = await this.followUps.getReminder(auth.scope, key, tx);
    if (!reminder) {
      throw new NotFoundException("Reminder not found");
    }
    return { reminder: reminderView(reminder, await this.visibleTaskId(reminder, ctx, tx)) };
  }

  private async visibleTaskId(
    { taskId }: EquipmentReminder,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ) {
    return taskId && (await this.tasks.canReadTask(taskId, ctx, tx)) ? taskId : null;
  }
}

const reminderView = (reminder: EquipmentReminder, taskId: string | null) => ({
  version: reminder.version,
  status: reminder.status,
  remindOn: reminder.remindOn,
  taskId,
});
