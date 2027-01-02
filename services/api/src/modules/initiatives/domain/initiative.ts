import {
  InitiativeTrackedFieldSchema,
  type Initiative,
  type InitiativeHistoryEntry,
  type InitiativeOpenStatus,
  type ListInitiativesQuery,
  type Milestone,
} from "@corely/contracts";
import { InitiativesRuleViolation } from "./initiatives-rule-violation";

export type InitiativeFields = Pick<
  Initiative,
  "name" | "description" | "ownerStaffId" | "memberStaffIds" | "startDate" | "targetDate"
> & { status: InitiativeOpenStatus };

export interface InitiativeChangeContext {
  now: string;
  actorUserId: string;
  newId: () => string;
}
export interface InitiativeChange {
  initiative: Initiative;
  history: InitiativeHistoryEntry;
}

const trackedFields = InitiativeTrackedFieldSchema.options;

/** The owner always has access, so an entry for the owner in the member list is dropped. */
function normalize(fields: InitiativeFields): InitiativeFields {
  if (fields.startDate && fields.targetDate && fields.startDate > fields.targetDate) {
    throw new InitiativesRuleViolation(
      "INVALID_DATES",
      "The start date must be on or before the target date"
    );
  }
  return {
    ...fields,
    memberStaffIds: fields.memberStaffIds.filter((id) => id !== fields.ownerStaffId),
  };
}

function assertActive(initiative: Initiative) {
  if (initiative.archivedAt) {
    throw new InitiativesRuleViolation(
      "INITIATIVE_ARCHIVED",
      "An archived initiative cannot be changed. Restore it first."
    );
  }
}

/** Archived and completed initiatives are read-only until restored or reopened. */
export function assertOpen(initiative: Initiative) {
  assertActive(initiative);
  if (initiative.status === "COMPLETED") {
    throw new InitiativesRuleViolation(
      "INITIATIVE_COMPLETED",
      "A completed initiative cannot be changed. Reopen it first."
    );
  }
}

/** Builds the next version and the history entry describing what differs from `before`. */
function change(
  before: Initiative | null,
  after: Initiative,
  kind: InitiativeHistoryEntry["kind"],
  context: InitiativeChangeContext,
  milestone: Milestone | null = null
): InitiativeChange {
  const previousMembers = before?.memberStaffIds ?? [];
  return {
    initiative: after,
    history: {
      initiativeId: after.id,
      version: after.version,
      kind,
      at: context.now,
      actorUserId: context.actorUserId,
      changes: trackedFields
        .map((field) => ({ field, from: before?.[field] ?? null, to: after[field] }))
        .filter(({ from, to }) => from !== to),
      membersAdded: after.memberStaffIds.filter((id) => !previousMembers.includes(id)),
      membersRemoved: previousMembers.filter((id) => !after.memberStaffIds.includes(id)),
      milestone,
    },
  };
}

/** The next version of a record, with the milestone the change is about, if any. */
export function next(
  current: Initiative,
  patch: Partial<Initiative>,
  kind: InitiativeHistoryEntry["kind"],
  context: InitiativeChangeContext,
  milestone: Milestone | null = null
): InitiativeChange {
  return change(
    current,
    { ...current, ...patch, version: current.version + 1, updatedAt: context.now },
    kind,
    context,
    milestone
  );
}

export function createInitiative(
  fields: InitiativeFields,
  context: InitiativeChangeContext
): InitiativeChange {
  return change(
    null,
    {
      id: context.newId(),
      version: 1,
      ...normalize(fields),
      milestones: [],
      createdAt: context.now,
      updatedAt: context.now,
      completedAt: null,
      archivedAt: null,
    },
    "CREATED",
    context
  );
}

/** Returns `null` when nothing changed, so no version or history entry is produced. */
export function updateInitiative(
  current: Initiative,
  fields: InitiativeFields,
  context: InitiativeChangeContext
): InitiativeChange | null {
  assertOpen(current);
  const result = next(current, normalize(fields), "UPDATED", context);
  const { changes, membersAdded, membersRemoved } = result.history;
  return changes.length || membersAdded.length || membersRemoved.length ? result : null;
}

export function completeInitiative(current: Initiative, context: InitiativeChangeContext) {
  assertOpen(current);
  return next(current, { status: "COMPLETED", completedAt: context.now }, "COMPLETED", context);
}

export function reopenInitiative(current: Initiative, context: InitiativeChangeContext) {
  assertActive(current);
  if (current.status !== "COMPLETED") {
    throw new InitiativesRuleViolation(
      "INITIATIVE_NOT_COMPLETED",
      "Only a completed initiative can be reopened"
    );
  }
  return next(current, { status: "ACTIVE", completedAt: null }, "REOPENED", context);
}

export function archiveInitiative(current: Initiative, context: InitiativeChangeContext) {
  assertActive(current);
  return next(current, { archivedAt: context.now }, "ARCHIVED", context);
}

export function restoreInitiative(current: Initiative, context: InitiativeChangeContext) {
  if (!current.archivedAt) {
    throw new InitiativesRuleViolation(
      "INITIATIVE_NOT_ARCHIVED",
      "This initiative is not archived"
    );
  }
  return next(current, { archivedAt: null }, "RESTORED", context);
}

/** Managers read every initiative; anyone else must be its owner or a member. */
export function canReadInitiative(
  initiative: Pick<Initiative, "ownerStaffId" | "memberStaffIds">,
  reader: { canManage: boolean; staffId: string | null }
): boolean {
  return (
    reader.canManage ||
    (reader.staffId !== null &&
      (initiative.ownerStaffId === reader.staffId ||
        initiative.memberStaffIds.includes(reader.staffId)))
  );
}

export function matchesInitiative(
  initiative: Initiative,
  filter: Pick<ListInitiativesQuery, "q" | "status" | "archived">
): boolean {
  const query = filter.q?.toLocaleLowerCase();
  return (
    (filter.archived === "all" || (filter.archived === "archived") === !!initiative.archivedAt) &&
    (!filter.status || initiative.status === filter.status) &&
    (!query ||
      [initiative.name, initiative.description ?? ""].some((text) =>
        text.toLocaleLowerCase().includes(query)
      ))
  );
}

/** Nearest target date first, undated last, then by name. */
export function compareInitiatives(a: Initiative, b: Initiative): number {
  return (
    Number(a.targetDate === null) - Number(b.targetDate === null) ||
    (a.targetDate ?? "").localeCompare(b.targetDate ?? "") ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id)
  );
}
