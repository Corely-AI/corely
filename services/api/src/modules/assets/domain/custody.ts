import type { AssignCustody, CustodyAssignment, Equipment, ReturnCustody } from "@corely/contracts";
import { ASSETS_LIMITS } from "@corely/contracts";
import { AssetsRuleViolation } from "./assets-rule-violation";

export interface CustodyChangeContext {
  now: string;
  actorUserId: string;
  newId: () => string;
}

/** Recorded times may run slightly ahead of the server clock, never further. */
export const CUSTODY_CLOCK_SKEW_MS = 5 * 60 * 1000;

function assertNotFuture(at: string, context: CustodyChangeContext) {
  if (Date.parse(at) > Date.parse(context.now) + CUSTODY_CLOCK_SKEW_MS) {
    throw new AssetsRuleViolation(
      "INVALID_EFFECTIVE_TIME",
      "A handover or return cannot be recorded for a future time"
    );
  }
}

/** Only items in service and in the register can be handed to someone. */
export function assertAssignable(equipment: Equipment): void {
  if (equipment.archivedAt || equipment.status !== "IN_SERVICE") {
    throw new AssetsRuleViolation(
      "EQUIPMENT_NOT_ASSIGNABLE",
      "Only equipment that is in service and not archived can be handed over"
    );
  }
}

export interface CustodyStart {
  equipment: Equipment;
  /** Earlier assignments of the same item, any order. */
  earlier: readonly CustodyAssignment[];
  input: AssignCustody;
  handedOverFromId?: string | null;
}

/** Starts a custody period. The caller guarantees that no assignment is active. */
export function startCustody(
  { equipment, earlier, input, handedOverFromId = null }: CustodyStart,
  context: CustodyChangeContext
): CustodyAssignment {
  assertAssignable(equipment);
  assertNotFuture(input.assignedAt, context);
  if (earlier.some((assignment) => assignment.status === "ACTIVE")) {
    throw new AssetsRuleViolation(
      "ALREADY_IN_CUSTODY",
      "This equipment is already held by someone. Record the return or a handover first."
    );
  }
  if (earlier.length >= ASSETS_LIMITS.assignmentsPerEquipment) {
    throw new AssetsRuleViolation(
      "CUSTODY_LIMIT_EXCEEDED",
      `Equipment keeps at most ${ASSETS_LIMITS.assignmentsPerEquipment} custody periods`
    );
  }
  const start = Date.parse(input.assignedAt);
  if (earlier.some((assignment) => Date.parse(assignment.returnedAt ?? "") > start)) {
    throw new AssetsRuleViolation(
      "INVALID_EFFECTIVE_TIME",
      "Custody cannot start before the previous holder returned the equipment"
    );
  }
  return {
    id: context.newId(),
    version: 1,
    equipmentId: equipment.id,
    staffId: input.staffId,
    status: "ACTIVE",
    assignedAt: input.assignedAt,
    conditionAtHandover: input.condition,
    expectedReturnDate: input.expectedReturnDate,
    requestId: input.requestId,
    note: input.note,
    handedOverFromId,
    acknowledgedAt: null,
    returnedAt: null,
    conditionAtReturn: null,
    returnNote: null,
    recordedByUserId: context.actorUserId,
    returnRecordedByUserId: null,
    createdAt: context.now,
    updatedAt: context.now,
  };
}

export function endCustody(
  current: CustodyAssignment,
  input: Omit<ReturnCustody, "version">,
  context: CustodyChangeContext
): CustodyAssignment {
  if (current.status !== "ACTIVE") {
    throw new AssetsRuleViolation("CUSTODY_ENDED", "This custody period has already ended");
  }
  assertNotFuture(input.returnedAt, context);
  if (Date.parse(input.returnedAt) < Date.parse(current.assignedAt)) {
    throw new AssetsRuleViolation(
      "INVALID_EFFECTIVE_TIME",
      "The return cannot be earlier than the handover"
    );
  }
  return {
    ...current,
    version: current.version + 1,
    status: "RETURNED",
    returnedAt: input.returnedAt,
    conditionAtReturn: input.condition,
    returnNote: input.note,
    returnRecordedByUserId: context.actorUserId,
    updatedAt: context.now,
  };
}

/** Returns `null` when the custodian has already acknowledged, so a repeat changes nothing. */
export function acknowledgeCustody(
  current: CustodyAssignment,
  context: CustodyChangeContext
): CustodyAssignment | null {
  if (current.status !== "ACTIVE") {
    throw new AssetsRuleViolation("CUSTODY_ENDED", "This custody period has already ended");
  }
  if (current.acknowledgedAt) {
    return null;
  }
  return {
    ...current,
    version: current.version + 1,
    acknowledgedAt: context.now,
    updatedAt: context.now,
  };
}

/** Newest custody period first. */
export function compareCustody(first: CustodyAssignment, second: CustodyAssignment): number {
  return (
    Date.parse(second.assignedAt) - Date.parse(first.assignedAt) ||
    second.createdAt.localeCompare(first.createdAt) ||
    second.id.localeCompare(first.id)
  );
}
