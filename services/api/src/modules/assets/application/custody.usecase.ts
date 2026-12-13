import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  AcknowledgeCustodySchema,
  AssignCustodySchema,
  HandoverCustodySchema,
  ListCustodyQuerySchema,
  ReturnCustodySchema,
  type AssignCustody,
  type CustodyAssignment,
  type CustodyAssignmentView,
  type CustodyList,
  type CustodyStaffOptions,
  type Equipment,
  type EquipmentCondition,
  type EquipmentCustody,
  type MyCustody,
  type ReturnCustody,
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
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import {
  acknowledgeCustody,
  compareCustody,
  endCustody,
  startCustody,
  type CustodyChangeContext,
} from "../domain/custody";
import { updateEquipment } from "../domain/equipment";
import {
  AssetsAccessService,
  CustodyPermissionSets,
  type AssetsAuthorization,
} from "./assets-access.service";
import { AssetsCommandRunner, staleVersion } from "./assets-command-runner";
import { custodyView, type StaffDirectory } from "./custody-view";
import {
  ASSETS_REPOSITORY,
  type AssetsRepositoryPort,
  type AssetsResultReference,
  type AssetsScope,
} from "./ports/assets-repository.port";
import {
  EQUIPMENT_REQUEST_LINKS,
  type EquipmentRequestLinksPort,
} from "./ports/equipment-request-links.port";

type ReturnInput = Omit<ReturnCustody, "version">;

/**
 * Who holds which item. Custody is exclusive and changes only through these commands; nothing
 * here approves a request, moves stock or changes a financial value.
 */
@Injectable()
export class CustodyUseCase {
  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepositoryPort,
    private readonly access: AssetsAccessService,
    private readonly runner: AssetsCommandRunner,
    private readonly staff: StaffOperationsLookup,
    @Inject(EQUIPMENT_REQUEST_LINKS) private readonly requests: EquipmentRequestLinksPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** Current holder and earlier custody periods of one item. */
  async forEquipment(equipmentId: string, ctx: UseCaseContext): Promise<EquipmentCustody> {
    const auth = await this.access.authorize(ctx, CustodyPermissionSets.read);
    const equipment = await this.requireEquipment(auth.scope, equipmentId);
    return this.project(auth, equipment);
  }

  /** Workspace overview. Departed custodians stay listed until the return is recorded. */
  async list(query: unknown, ctx: UseCaseContext): Promise<CustodyList> {
    const auth = await this.access.authorize(ctx, CustodyPermissionSets.read);
    const {
      state = "active",
      page = 1,
      pageSize = 25,
      departed,
      staffId,
    } = ListCustodyQuerySchema.parse(query);
    const [assignments, equipment, directory, own] = await Promise.all([
      this.repo.listAssignments(auth.scope),
      this.repo.listEquipment(auth.scope),
      this.directory(auth.scope),
      this.ownStaffIds(auth),
    ]);
    const byId = new Map(equipment.map((item) => [item.id, item]));
    const isDeparted = (assignment: CustodyAssignment) =>
      Boolean(directory.get(assignment.staffId)?.archivedAt) || !directory.has(assignment.staffId);
    const matches = assignments
      .filter(
        (assignment) =>
          (state === "all" || (state === "active") === (assignment.status === "ACTIVE")) &&
          (!staffId || assignment.staffId === staffId) &&
          (departed === undefined || (departed === "true") === isDeparted(assignment))
      )
      .sort(compareCustody);
    return {
      items: await this.visibleRequests(
        matches
          .slice((page - 1) * pageSize, page * pageSize)
          .flatMap((assignment) => custodyView(assignment, byId, directory, own)),
        auth
      ),
      page,
      pageSize,
      total: matches.length,
      outstandingFromDeparted: assignments.filter(
        (assignment) => assignment.status === "ACTIVE" && isDeparted(assignment)
      ).length,
      access: { canManage: auth.access.canManageCustody },
    };
  }

  /** Items the signed-in person holds. Needs no register or custody overview permission. */
  async mine(ctx: UseCaseContext): Promise<MyCustody> {
    return this.ownItems(await this.access.authorize(ctx, CustodyPermissionSets.self));
  }

  private async ownItems(auth: AssetsAuthorization, tx?: TransactionContext): Promise<MyCustody> {
    const own = await this.staff.forAccount(auth.scope, auth.userId, tx);
    if (!own) {
      return { staffLinked: false, items: [] };
    }
    const [assignments, equipment] = await Promise.all([
      this.repo.listAssignments(auth.scope, undefined, tx),
      this.repo.listEquipment(auth.scope, tx),
    ]);
    const byId = new Map(equipment.map((item) => [item.id, item]));
    const directory: StaffDirectory = new Map([[own.id, own]]);
    return {
      staffLinked: true,
      items: await this.visibleRequests(
        assignments
          .filter((assignment) => assignment.status === "ACTIVE" && assignment.staffId === own.id)
          .sort(compareCustody)
          .flatMap((assignment) => custodyView(assignment, byId, directory, new Set([own.id]))),
        auth
      ),
    };
  }

  /** Active staff an item can be handed to: id and display name only. */
  async staffOptions(ctx: UseCaseContext): Promise<CustodyStaffOptions> {
    const auth = await this.access.authorize(ctx, CustodyPermissionSets.manage);
    return {
      items: (await this.staff.list(auth.scope))
        .filter((profile) => !profile.archivedAt)
        .map((profile) => ({ staffId: profile.id, displayName: profile.displayName }))
        .sort(
          (a, b) => a.displayName.localeCompare(b.displayName) || a.staffId.localeCompare(b.staffId)
        ),
    };
  }

  assign(equipmentId: string, body: unknown, key: string | undefined, ctx: UseCaseContext) {
    const input = AssignCustodySchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: CustodyPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["custody.assign", equipmentId, input],
      replay: this.replay,
      run: async (auth, tx) => {
        const equipment = await this.requireEquipment(auth.scope, equipmentId, tx);
        const assignment = await this.start(auth, ctx, equipment, input, null, tx);
        await this.log(auth, "assets.custody.assigned", assignment, tx);
        return this.result(auth, assignment.equipmentId, tx);
      },
    });
  }

  /** Return and next handover in one transaction: the item is never without a recorded holder. */
  handover(
    equipmentId: string,
    assignmentId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { version, toStaffId, effectiveAt, ...rest } = HandoverCustodySchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: CustodyPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: [
        "custody.handover",
        equipmentId,
        assignmentId,
        version,
        toStaffId,
        effectiveAt,
        rest,
      ],
      replay: this.replay,
      run: async (auth, tx) => {
        const current = await this.requireAssignment(
          auth.scope,
          equipmentId,
          assignmentId,
          version,
          tx
        );
        if (current.staffId === toStaffId) {
          throw new AssetsRuleViolation(
            "SAME_CUSTODIAN",
            "This person already holds the equipment"
          );
        }
        const ended = await this.end(
          auth,
          current,
          { returnedAt: effectiveAt, condition: rest.condition, note: null },
          tx
        );
        const equipment = await this.requireEquipment(auth.scope, equipmentId, tx);
        const next = await this.start(
          auth,
          ctx,
          equipment,
          { staffId: toStaffId, assignedAt: effectiveAt, ...rest },
          ended.id,
          tx
        );
        await this.log(auth, "assets.custody.handed-over", next, tx, {
          fromAssignmentId: ended.id,
        });
        return this.result(auth, equipmentId, tx);
      },
    });
  }

  /** Allowed for a departed custodian too: that is how an outstanding return is closed. */
  returnItem(
    equipmentId: string,
    assignmentId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { version, ...input } = ReturnCustodySchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: CustodyPermissionSets.manage,
      idempotencyKey: key,
      fingerprint: ["custody.return", equipmentId, assignmentId, version, input],
      replay: this.replay,
      run: async (auth, tx) => {
        const current = await this.requireAssignment(
          auth.scope,
          equipmentId,
          assignmentId,
          version,
          tx
        );
        const ended = await this.end(auth, current, input, tx);
        await this.log(auth, "assets.custody.returned", ended, tx);
        return this.result(auth, equipmentId, tx);
      },
    });
  }

  /** Only the custodian's own account can acknowledge; nobody can do it on their behalf. */
  acknowledge(
    equipmentId: string,
    assignmentId: string,
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<MyCustody> {
    const input = AcknowledgeCustodySchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: CustodyPermissionSets.self,
      idempotencyKey: key,
      fingerprint: ["custody.acknowledge", equipmentId, assignmentId, input],
      replay: (auth, _reference, tx) => this.ownItems(auth, tx),
      run: async (auth, tx) => {
        const current = await this.repo.getAssignment(auth.scope, equipmentId, assignmentId, tx);
        const own = await this.staff.forAccount(auth.scope, auth.userId, tx);
        if (!current || !own || current.staffId !== own.id) {
          // Also the answer for someone else's assignment.
          throw new NotFoundException("Custody record not found");
        }
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const next = acknowledgeCustody(current, this.context(auth));
        if (next) {
          await this.repo.saveAssignment(auth.scope, next, tx);
          await this.log(auth, "assets.custody.acknowledged", next, tx);
        }
        return {
          result: await this.ownItems(auth, tx),
          reference: { kind: "equipment", id: equipmentId },
        };
      },
    });
  }

  private async start(
    auth: AssetsAuthorization,
    ctx: UseCaseContext,
    equipment: Equipment,
    input: AssignCustody,
    handedOverFromId: string | null,
    tx: TransactionContext
  ): Promise<CustodyAssignment> {
    if (input.requestId && !(await this.requests.isLinkable(input.requestId, ctx))) {
      throw new AssetsRuleViolation(
        "REQUEST_UNAVAILABLE",
        "Link an equipment request you can open, or leave the link empty"
      );
    }
    // People lock after the Assets lock: the profile cannot be archived under this write.
    await this.staff.lock(auth.scope, tx);
    const custodian = await this.staff.get(auth.scope, input.staffId, tx);
    if (!custodian || custodian.archivedAt) {
      // Also the answer for a staff id of another workspace or tenant.
      throw new AssetsRuleViolation(
        "CUSTODIAN_UNAVAILABLE",
        "Choose an active staff member of this workspace"
      );
    }
    const context = this.context(auth);
    const assignment = startCustody(
      {
        equipment,
        earlier: await this.repo.listAssignments(auth.scope, equipment.id, tx),
        input,
        handedOverFromId,
      },
      context
    );
    // Insert-only claim: the unique key rejects a second holder even without the advisory lock.
    await this.repo.claimCustody(auth.scope, equipment.id, assignment.id, tx);
    await this.repo.saveAssignment(auth.scope, assignment, tx);
    await this.recordCondition(auth, equipment, input.condition, context, tx);
    return assignment;
  }

  private async end(
    auth: AssetsAuthorization,
    current: CustodyAssignment,
    input: ReturnInput,
    tx: TransactionContext
  ): Promise<CustodyAssignment> {
    const context = this.context(auth);
    const ended = endCustody(current, input, context);
    await this.repo.saveAssignment(auth.scope, ended, tx);
    await this.repo.releaseCustody(auth.scope, current.equipmentId, tx);
    const equipment = await this.requireEquipment(auth.scope, current.equipmentId, tx);
    await this.recordCondition(auth, equipment, input.condition, context, tx);
    return ended;
  }

  /** A condition seen at handover or return becomes the item's condition, with history. */
  private async recordCondition(
    auth: AssetsAuthorization,
    equipment: Equipment,
    condition: EquipmentCondition,
    context: CustodyChangeContext,
    tx: TransactionContext
  ) {
    if (equipment.archivedAt || equipment.condition === condition) {
      return;
    }
    const { id, version, documents, createdAt, updatedAt, archivedAt, ...fields } = equipment;
    void [id, version, documents, createdAt, updatedAt, archivedAt];
    const change = updateEquipment(equipment, { ...fields, condition }, context);
    if (change) {
      await this.repo.saveEquipment(auth.scope, change.equipment, tx);
      await this.repo.appendHistory(auth.scope, change.history, tx);
    }
  }

  private async log(
    auth: AssetsAuthorization,
    action: string,
    assignment: CustodyAssignment,
    tx: TransactionContext,
    extra: Record<string, string> = {}
  ) {
    // Record references only: no names, notes or conditions.
    await this.audit.log(
      {
        tenantId: auth.scope.tenantId,
        userId: auth.userId,
        action,
        entityType: "EquipmentCustody",
        entityId: assignment.id,
        metadata: {
          workspaceId: auth.scope.workspaceId,
          equipmentId: assignment.equipmentId,
          staffId: assignment.staffId,
          version: assignment.version,
          ...(assignment.requestId ? { requestId: assignment.requestId } : {}),
          ...extra,
        },
      },
      tx
    );
  }

  private async result(auth: AssetsAuthorization, equipmentId: string, tx: TransactionContext) {
    const equipment = await this.requireEquipment(auth.scope, equipmentId, tx);
    return {
      result: await this.project(auth, equipment, tx),
      reference: { kind: "equipment", id: equipmentId } satisfies AssetsResultReference,
    };
  }

  private async project(
    auth: AssetsAuthorization,
    equipment: Equipment,
    tx?: TransactionContext
  ): Promise<EquipmentCustody> {
    const [assignments, directory, own] = await Promise.all([
      this.repo.listAssignments(auth.scope, equipment.id, tx),
      this.directory(auth.scope, tx),
      this.ownStaffIds(auth, tx),
    ]);
    const byId = new Map([[equipment.id, equipment]]);
    const views = await this.visibleRequests(
      assignments
        .sort(compareCustody)
        .flatMap((assignment) => custodyView(assignment, byId, directory, own)),
      auth
    );
    return {
      current: views.find((item) => item.status === "ACTIVE") ?? null,
      past: views.filter((item) => item.status === "RETURNED"),
      access: { canManage: auth.access.canManageCustody },
    };
  }

  private visibleRequests(views: CustodyAssignmentView[], auth: AssetsAuthorization) {
    const context = { ...auth.scope, userId: auth.userId };
    const checks = new Map<string, Promise<boolean>>();
    return Promise.all(
      views.map(async (view) => {
        if (!view.requestId) {
          return view;
        }
        let visible = checks.get(view.requestId);
        if (!visible) {
          visible = this.requests.isLinkable(view.requestId, context);
          checks.set(view.requestId, visible);
        }
        return (await visible) ? view : { ...view, requestId: null };
      })
    );
  }

  private async directory(scope: AssetsScope, tx?: TransactionContext): Promise<StaffDirectory> {
    return new Map((await this.staff.list(scope, tx)).map((profile) => [profile.id, profile]));
  }

  private async ownStaffIds(auth: AssetsAuthorization, tx?: TransactionContext) {
    const own = await this.staff.forAccount(auth.scope, auth.userId, tx);
    return new Set(own ? [own.id] : []);
  }

  private context(auth: AssetsAuthorization): CustodyChangeContext {
    return { now: this.clock.now().toISOString(), actorUserId: auth.userId, newId: randomUUID };
  }

  private async requireEquipment(scope: AssetsScope, id: string, tx?: TransactionContext) {
    const equipment = await this.repo.getEquipment(scope, id, tx);
    if (!equipment) {
      throw new NotFoundException("Equipment not found");
    }
    return equipment;
  }

  private async requireAssignment(
    scope: AssetsScope,
    equipmentId: string,
    id: string,
    version: number,
    tx: TransactionContext
  ) {
    const assignment = await this.repo.getAssignment(scope, equipmentId, id, tx);
    if (!assignment) {
      throw new NotFoundException("Custody record not found");
    }
    if (assignment.version !== version) {
      throw staleVersion();
    }
    return assignment;
  }

  private readonly replay = async (
    auth: AssetsAuthorization,
    reference: AssetsResultReference,
    tx: TransactionContext
  ): Promise<EquipmentCustody> =>
    this.project(auth, await this.requireEquipment(auth.scope, reference.id, tx), tx);
}
