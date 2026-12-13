import {
  ASSETS_LIMITS,
  EquipmentTrackedFieldSchema,
  normalizeAssetIdentifier,
  type Equipment,
  type EquipmentDocument,
  type EquipmentHistoryEntry,
  type EquipmentTrackedField,
} from "@corely/contracts";
import { AssetsRuleViolation } from "./assets-rule-violation";

export type EquipmentFields = Pick<Equipment, EquipmentTrackedField>;

export interface EquipmentChangeContext {
  now: string;
  actorUserId: string;
  newId: () => string;
}

export interface EquipmentChange {
  equipment: Equipment;
  history: EquipmentHistoryEntry;
}

/** Identifier index keys an equipment record occupies within its workspace. */
export interface EquipmentIdentifierKeys {
  assetTag: string;
  serialNumber: string | null;
}

export function identifierKeys(
  fields: Pick<Equipment, "assetTag" | "serialNumber">
): EquipmentIdentifierKeys {
  return {
    assetTag: normalizeAssetIdentifier(fields.assetTag),
    serialNumber: fields.serialNumber ? normalizeAssetIdentifier(fields.serialNumber) : null,
  };
}

const trackedFields = EquipmentTrackedFieldSchema.options;

function assertWarranty(fields: EquipmentFields) {
  if (
    fields.warrantyStartDate &&
    fields.warrantyEndDate &&
    fields.warrantyStartDate > fields.warrantyEndDate
  ) {
    throw new AssetsRuleViolation(
      "INVALID_WARRANTY",
      "The warranty must start on or before its end date"
    );
  }
}

function assertActive(equipment: Equipment) {
  if (equipment.archivedAt) {
    throw new AssetsRuleViolation(
      "EQUIPMENT_ARCHIVED",
      "Archived equipment cannot be changed. Restore it first."
    );
  }
}

function entry(
  equipment: Equipment,
  kind: EquipmentHistoryEntry["kind"],
  context: EquipmentChangeContext,
  changes: EquipmentHistoryEntry["changes"] = [],
  documentId: string | null = null
): EquipmentHistoryEntry {
  return {
    equipmentId: equipment.id,
    version: equipment.version,
    kind,
    at: context.now,
    actorUserId: context.actorUserId,
    changes,
    documentId,
  };
}

export function registerEquipment(
  fields: EquipmentFields,
  context: EquipmentChangeContext
): EquipmentChange {
  assertWarranty(fields);
  const equipment: Equipment = {
    id: context.newId(),
    version: 1,
    ...fields,
    documents: [],
    createdAt: context.now,
    updatedAt: context.now,
    archivedAt: null,
  };
  const changes = trackedFields
    .filter((field) => fields[field] !== null)
    .map((field) => ({ field, from: null, to: fields[field] }));
  return { equipment, history: entry(equipment, "CREATED", context, changes) };
}

/** Returns `null` when nothing tracked changed, so no version or history entry is produced. */
export function updateEquipment(
  current: Equipment,
  fields: EquipmentFields,
  context: EquipmentChangeContext
): EquipmentChange | null {
  assertActive(current);
  assertWarranty(fields);
  const changes = trackedFields
    .filter((field) => current[field] !== fields[field])
    .map((field) => ({ field, from: current[field], to: fields[field] }));
  if (changes.length === 0) {
    return null;
  }
  const equipment: Equipment = {
    ...current,
    ...fields,
    version: current.version + 1,
    updatedAt: context.now,
  };
  return { equipment, history: entry(equipment, "UPDATED", context, changes) };
}

export function archiveEquipment(
  current: Equipment,
  context: EquipmentChangeContext
): EquipmentChange {
  assertActive(current);
  const equipment: Equipment = {
    ...current,
    version: current.version + 1,
    updatedAt: context.now,
    archivedAt: context.now,
  };
  return { equipment, history: entry(equipment, "ARCHIVED", context) };
}

export function restoreEquipment(
  current: Equipment,
  context: EquipmentChangeContext
): EquipmentChange {
  if (!current.archivedAt) {
    throw new AssetsRuleViolation("EQUIPMENT_NOT_ARCHIVED", "This equipment is not archived");
  }
  const equipment: Equipment = {
    ...current,
    version: current.version + 1,
    updatedAt: context.now,
    archivedAt: null,
  };
  return { equipment, history: entry(equipment, "RESTORED", context) };
}

/** Call before storing the file so a full or archived record never receives an upload. */
export function assertCanAddDocument(current: Equipment): void {
  assertActive(current);
  if (current.documents.length >= ASSETS_LIMITS.documentsPerEquipment) {
    throw new AssetsRuleViolation(
      "DOCUMENT_LIMIT_EXCEEDED",
      `Equipment holds at most ${ASSETS_LIMITS.documentsPerEquipment} documents`
    );
  }
}

export function addDocument(
  current: Equipment,
  document: EquipmentDocument,
  context: EquipmentChangeContext
): EquipmentChange {
  assertCanAddDocument(current);
  const equipment: Equipment = {
    ...current,
    documents: [...current.documents, document],
    version: current.version + 1,
    updatedAt: context.now,
  };
  return {
    equipment,
    history: entry(equipment, "DOCUMENT_ADDED", context, [], document.documentId),
  };
}

export function removeDocument(
  current: Equipment,
  documentId: string,
  context: EquipmentChangeContext
): EquipmentChange {
  assertActive(current);
  if (!current.documents.some((document) => document.documentId === documentId)) {
    throw new AssetsRuleViolation(
      "DOCUMENT_NOT_FOUND",
      "This document is not kept with the equipment"
    );
  }
  const equipment: Equipment = {
    ...current,
    documents: current.documents.filter((document) => document.documentId !== documentId),
    version: current.version + 1,
    updatedAt: context.now,
  };
  return { equipment, history: entry(equipment, "DOCUMENT_REMOVED", context, [], documentId) };
}

export interface EquipmentFilter {
  q?: string;
  archived: "active" | "archived" | "all";
  status?: Equipment["status"];
  condition?: Equipment["condition"];
}

/** Manual lookup: identifiers match in normalized form, descriptive text case-insensitively. */
export function matchesEquipment(equipment: Equipment, filter: EquipmentFilter): boolean {
  if (
    filter.archived === "active"
      ? equipment.archivedAt
      : filter.archived === "archived" && !equipment.archivedAt
  ) {
    return false;
  }
  if (filter.status && equipment.status !== filter.status) {
    return false;
  }
  if (filter.condition && equipment.condition !== filter.condition) {
    return false;
  }
  const query = filter.q?.trim();
  if (!query) {
    return true;
  }
  const identifier = normalizeAssetIdentifier(query);
  const keys = identifierKeys(equipment);
  if (
    identifier &&
    (keys.assetTag.includes(identifier) || keys.serialNumber?.includes(identifier))
  ) {
    return true;
  }
  const text = query.toLocaleLowerCase();
  return [equipment.name, equipment.category, equipment.location].some((value) =>
    value?.toLocaleLowerCase().includes(text)
  );
}

export function compareEquipment(first: Equipment, second: Equipment): number {
  return (
    first.assetTag.localeCompare(second.assetTag, undefined, { numeric: true }) ||
    first.id.localeCompare(second.id)
  );
}
