import { describe, expect, it } from "vitest";
import { ASSETS_LIMITS, type CustodyAssignment, type Equipment } from "@corely/contracts";
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import {
  acknowledgeCustody,
  compareCustody,
  endCustody,
  startCustody,
  type CustodyChangeContext,
} from "../domain/custody";

const now = "2026-12-12T10:00:00.000Z";
let ids = 0;
const context = (overrides: Partial<CustodyChangeContext> = {}): CustodyChangeContext => ({
  now,
  actorUserId: "user-1",
  newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
  ...overrides,
});
const equipment = (overrides: Partial<Equipment> = {}): Equipment => ({
  id: "11111111-1111-4111-8111-111111111111",
  version: 1,
  assetTag: "LT-0042",
  serialNumber: null,
  name: "Laptop 14",
  category: null,
  description: null,
  location: null,
  condition: "GOOD",
  status: "IN_SERVICE",
  warrantyStartDate: null,
  warrantyEndDate: null,
  warrantyNote: null,
  documents: [],
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  ...overrides,
});
const input = (overrides: object = {}) => ({
  staffId: "staff-lena",
  assignedAt: "2026-12-12T09:00:00.000Z",
  condition: "GOOD" as const,
  expectedReturnDate: null,
  requestId: null,
  note: null,
  ...overrides,
});
const start = (earlier: CustodyAssignment[] = [], overrides: object = {}) =>
  startCustody({ equipment: equipment(), earlier, input: input(overrides) }, context());
const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof AssetsRuleViolation ? error.code : String(error);
  }
  return "no error";
};

describe("custody rules", () => {
  it("starts an unacknowledged active period with the recorded condition", () => {
    expect(start([], { expectedReturnDate: "2027-01-31", requestId: "req-1" })).toMatchObject({
      version: 1,
      status: "ACTIVE",
      staffId: "staff-lena",
      conditionAtHandover: "GOOD",
      expectedReturnDate: "2027-01-31",
      requestId: "req-1",
      acknowledgedAt: null,
      returnedAt: null,
      handedOverFromId: null,
      recordedByUserId: "user-1",
    });
  });

  it("refuses a second holder while a period is active", () => {
    expect(code(() => start([start()]))).toBe("ALREADY_IN_CUSTODY");
  });

  it("reports the custody-specific error after the equipment reaches its custody history limit", () => {
    const returned = endCustody(
      start(),
      { returnedAt: "2026-12-12T09:30:00.000Z", condition: "GOOD", note: null },
      context()
    );
    const earlier = Array.from({ length: ASSETS_LIMITS.assignmentsPerEquipment }, () => returned);

    expect(code(() => start(earlier))).toBe("CUSTODY_LIMIT_EXCEEDED");
  });

  it("hands over only equipment that is in service and in the register", () => {
    for (const item of [
      equipment({ archivedAt: now }),
      equipment({ status: "IN_REPAIR" }),
      equipment({ status: "LOST" }),
      equipment({ status: "RETIRED" }),
    ]) {
      expect(
        code(() => startCustody({ equipment: item, earlier: [], input: input() }, context()))
      ).toBe("EQUIPMENT_NOT_ASSIGNABLE");
    }
  });

  it("accepts a small clock skew but no future handover or return", () => {
    expect(start([], { assignedAt: "2026-12-12T10:04:00.000Z" }).status).toBe("ACTIVE");
    expect(code(() => start([], { assignedAt: "2026-12-12T10:06:00.000Z" }))).toBe(
      "INVALID_EFFECTIVE_TIME"
    );
    expect(
      code(() =>
        endCustody(
          start(),
          { returnedAt: "2026-12-12T10:06:00.000Z", condition: "GOOD", note: null },
          context()
        )
      )
    ).toBe("INVALID_EFFECTIVE_TIME");
  });

  it("ends a period once, never before it started", () => {
    const active = start();
    expect(
      code(() =>
        endCustody(
          active,
          { returnedAt: "2026-12-12T08:59:59.000Z", condition: "GOOD", note: null },
          context()
        )
      )
    ).toBe("INVALID_EFFECTIVE_TIME");
    const ended = endCustody(
      active,
      { returnedAt: "2026-12-12T09:30:00.000Z", condition: "DAMAGED", note: "Cracked lid" },
      context({ actorUserId: "user-2" })
    );
    expect(ended).toMatchObject({
      version: 2,
      status: "RETURNED",
      returnedAt: "2026-12-12T09:30:00.000Z",
      conditionAtReturn: "DAMAGED",
      returnNote: "Cracked lid",
      returnRecordedByUserId: "user-2",
      conditionAtHandover: "GOOD",
    });
    expect(
      code(() => endCustody(ended, { returnedAt: now, condition: "GOOD", note: null }, context()))
    ).toBe("CUSTODY_ENDED");
  });

  it("does not let the next period start before the previous return", () => {
    const ended = endCustody(
      start(),
      { returnedAt: "2026-12-12T09:30:00.000Z", condition: "GOOD", note: null },
      context()
    );
    expect(code(() => start([ended], { assignedAt: "2026-12-12T09:29:59.000Z" }))).toBe(
      "INVALID_EFFECTIVE_TIME"
    );
    // A direct handover starts at the instant the previous period ended.
    expect(start([ended], { assignedAt: "2026-12-12T09:30:00.000Z" }).status).toBe("ACTIVE");
  });

  it("acknowledges once and only while the period is active", () => {
    const active = start();
    const acknowledged = acknowledgeCustody(active, context());
    expect(acknowledged).toMatchObject({ version: 2, acknowledgedAt: now });
    expect(acknowledged && acknowledgeCustody(acknowledged, context())).toBeNull();
    const ended = endCustody(
      active,
      { returnedAt: "2026-12-12T09:30:00.000Z", condition: "GOOD", note: null },
      context()
    );
    expect(code(() => acknowledgeCustody(ended, context()))).toBe("CUSTODY_ENDED");
  });

  it("orders periods newest first", () => {
    const first = start([], { assignedAt: "2026-12-10T09:00:00.000Z" });
    const second = start([], { assignedAt: "2026-12-11T09:00:00.000Z" });
    expect([first, second].sort(compareCustody)).toEqual([second, first]);
  });
});
