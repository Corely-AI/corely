import { describe, expect, it } from "vitest";
import {
  CreateEquipmentSchema,
  UpdateEquipmentSchema,
  normalizeAssetIdentifier,
  type Equipment,
} from "@corely/contracts";
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import {
  archiveEquipment,
  addDocument,
  assertCanAddDocument,
  compareEquipment,
  identifierKeys,
  matchesEquipment,
  registerEquipment,
  removeDocument,
  restoreEquipment,
  updateEquipment,
  type EquipmentFields,
} from "../domain/equipment";

let nextId = 0;
const context = (now = "2026-12-12T09:00:00.000Z") => ({
  now,
  actorUserId: "user-1",
  newId: () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`,
});
const fields = (overrides: Partial<EquipmentFields> = {}): EquipmentFields => ({
  assetTag: "LT-0042",
  serialNumber: "SN 55/A",
  name: "Laptop 14",
  category: "Laptops",
  description: null,
  location: "Berlin office",
  condition: "GOOD",
  status: "IN_SERVICE",
  warrantyStartDate: "2026-01-01",
  warrantyEndDate: "2028-12-31",
  warrantyNote: null,
  ...overrides,
});
const registered = (overrides: Partial<EquipmentFields> = {}): Equipment =>
  registerEquipment(fields(overrides), context()).equipment;
const code = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof AssetsRuleViolation ? `${error.code}:${error.kind}` : String(error);
  }
  return "no error";
};

describe("equipment identifiers", () => {
  it("compares tags and serial numbers without case, spacing or punctuation", () => {
    expect(normalizeAssetIdentifier(" lt-0042 ")).toBe("LT0042");
    expect(normalizeAssetIdentifier("LT 0042")).toBe("LT0042");
    expect(normalizeAssetIdentifier("\u1100-\u1161")).toBe("\uAC00");
    expect(normalizeAssetIdentifier("\u1100\u1161")).toBe("\uAC00");
    expect(normalizeAssetIdentifier("ｌｔ／００４２")).toBe("LT0042");
    expect(identifierKeys({ assetTag: "lt_0042", serialNumber: null })).toEqual({
      assetTag: "LT0042",
      serialNumber: null,
    });
  });

  it("rejects identifiers without a letter or digit, or with unsupported characters", () => {
    const parse = (assetTag: string) =>
      CreateEquipmentSchema.safeParse({ assetTag, name: "Drill" }).success;
    expect(parse("LT-0042")).toBe(true);
    expect(parse("Bohrmaschine #3")).toBe(true);
    expect(parse("")).toBe(false);
    expect(parse("-")).toBe(false);
    expect(parse("LT<0042>")).toBe(false);
    expect(parse("x".repeat(65))).toBe(false);
  });

  it("applies register defaults and rejects a warranty that ends before it starts", () => {
    expect(CreateEquipmentSchema.parse({ assetTag: "A1", name: "Drill" })).toMatchObject({
      serialNumber: null,
      condition: "GOOD",
      status: "IN_SERVICE",
      warrantyEndDate: null,
    });
    expect(
      UpdateEquipmentSchema.safeParse({
        version: 1,
        ...fields({ warrantyStartDate: "2027-01-02", warrantyEndDate: "2027-01-01" }),
      }).success
    ).toBe(false);
    expect(
      CreateEquipmentSchema.safeParse({ assetTag: "A1", name: "Drill", purchasePrice: 10 }).success
    ).toBe(false);
    expect(
      code(() =>
        registerEquipment(
          fields({ warrantyStartDate: "2027-01-02", warrantyEndDate: "2027-01-01" }),
          context()
        )
      )
    ).toBe("INVALID_WARRANTY:invalid");
  });
});

describe("equipment lifecycle and history", () => {
  it("registers at version 1 with a history entry listing the recorded fields", () => {
    const { equipment, history } = registerEquipment(fields(), context());
    expect(equipment).toMatchObject({ version: 1, documents: [], archivedAt: null });
    expect(history).toMatchObject({ kind: "CREATED", version: 1, actorUserId: "user-1" });
    expect(history.changes.map((change) => change.field)).toEqual([
      "assetTag",
      "serialNumber",
      "name",
      "category",
      "location",
      "condition",
      "status",
      "warrantyStartDate",
      "warrantyEndDate",
    ]);
  });

  it("records only the fields that changed and skips a no-op update", () => {
    const current = registered();
    expect(updateEquipment(current, fields(), context())).toBeNull();
    const change = updateEquipment(
      current,
      fields({ condition: "DAMAGED", location: "Repair shelf", status: "IN_REPAIR" }),
      context("2026-12-13T09:00:00.000Z")
    );
    expect(change?.equipment).toMatchObject({ version: 2, condition: "DAMAGED" });
    expect(change?.equipment.createdAt).toBe(current.createdAt);
    expect(change?.history.changes).toEqual([
      { field: "location", from: "Berlin office", to: "Repair shelf" },
      { field: "condition", from: "GOOD", to: "DAMAGED" },
      { field: "status", from: "IN_SERVICE", to: "IN_REPAIR" },
    ]);
  });

  it("archives without losing fields, blocks changes while archived and restores", () => {
    const current = registered();
    const archived = archiveEquipment(current, context("2026-12-14T09:00:00.000Z"));
    expect(archived.equipment).toMatchObject({
      version: 2,
      assetTag: "LT-0042",
      archivedAt: "2026-12-14T09:00:00.000Z",
    });
    expect(archived.history.kind).toBe("ARCHIVED");
    expect(code(() => archiveEquipment(archived.equipment, context()))).toBe(
      "EQUIPMENT_ARCHIVED:conflict"
    );
    expect(code(() => updateEquipment(archived.equipment, fields({ name: "x" }), context()))).toBe(
      "EQUIPMENT_ARCHIVED:conflict"
    );
    expect(code(() => assertCanAddDocument(archived.equipment))).toBe(
      "EQUIPMENT_ARCHIVED:conflict"
    );
    expect(code(() => restoreEquipment(current, context()))).toBe(
      "EQUIPMENT_NOT_ARCHIVED:conflict"
    );
    const restored = restoreEquipment(archived.equipment, context());
    expect(restored.equipment).toMatchObject({ version: 3, archivedAt: null });
    expect(restored.history.kind).toBe("RESTORED");
  });

  it("keeps documents up to the limit and removes only documents it holds", () => {
    const doc = (id: string) => ({
      documentId: id,
      filename: "warranty.pdf",
      contentType: "application/pdf" as const,
      sizeBytes: 10,
      createdAt: "2026-12-12T09:00:00.000Z",
    });
    let current = addDocument(registered(), doc("doc-1"), context()).equipment;
    expect(current).toMatchObject({ version: 2, documents: [{ documentId: "doc-1" }] });
    expect(code(() => removeDocument(current, "doc-2", context()))).toBe(
      "DOCUMENT_NOT_FOUND:not-found"
    );
    const removed = removeDocument(current, "doc-1", context());
    expect(removed.equipment.documents).toEqual([]);
    expect(removed.history).toMatchObject({ kind: "DOCUMENT_REMOVED", documentId: "doc-1" });
    for (let index = 2; index <= 10; index += 1) {
      current = addDocument(current, doc(`doc-${index}`), context()).equipment;
    }
    expect(code(() => assertCanAddDocument(current))).toBe("DOCUMENT_LIMIT_EXCEEDED:invalid");
    expect(code(() => addDocument(current, doc("doc-11"), context()))).toBe(
      "DOCUMENT_LIMIT_EXCEEDED:invalid"
    );
  });
});

describe("manual equipment lookup", () => {
  const laptop = registered();
  const drill = registered({
    assetTag: "TOOL-7",
    serialNumber: null,
    name: "Bohrmaschine",
    category: "Tools",
    location: "Van 2",
    condition: "FAIR",
  });
  const archived = archiveEquipment(registered({ assetTag: "OLD-1" }), context()).equipment;
  const find = (filter: Parameters<typeof matchesEquipment>[1]) =>
    [laptop, drill, archived]
      .filter((equipment) => matchesEquipment(equipment, filter))
      .map((equipment) => equipment.assetTag);

  it("finds by partial tag or serial number, name, category and location", () => {
    expect(find({ archived: "active", q: "lt 42" })).toEqual([]);
    expect(find({ archived: "active", q: "lt0042" })).toEqual(["LT-0042"]);
    expect(find({ archived: "active", q: "0042" })).toEqual(["LT-0042"]);
    expect(find({ archived: "active", q: "sn55" })).toEqual(["LT-0042"]);
    expect(find({ archived: "active", q: "bohr" })).toEqual(["TOOL-7"]);
    expect(find({ archived: "active", q: "VAN" })).toEqual(["TOOL-7"]);
    expect(find({ archived: "active", q: "tools" })).toEqual(["TOOL-7"]);
    expect(find({ archived: "active", q: "nothing" })).toEqual([]);
  });

  it("filters by archive state, lifecycle status and condition", () => {
    expect(find({ archived: "active" })).toEqual(["LT-0042", "TOOL-7"]);
    expect(find({ archived: "archived" })).toEqual(["OLD-1"]);
    expect(find({ archived: "all" })).toHaveLength(3);
    expect(find({ archived: "all", condition: "FAIR" })).toEqual(["TOOL-7"]);
    expect(find({ archived: "active", status: "RETIRED" })).toEqual([]);
  });

  it("orders tags naturally", () => {
    const tags = ["A-10", "A-9", "A-100"].map((assetTag) => registered({ assetTag }));
    expect(tags.sort(compareEquipment).map((equipment) => equipment.assetTag)).toEqual([
      "A-9",
      "A-10",
      "A-100",
    ]);
  });
});
