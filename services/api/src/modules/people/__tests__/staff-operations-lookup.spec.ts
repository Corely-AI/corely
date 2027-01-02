import { describe, expect, it } from "vitest";
import { StaffProfileSchema, type StaffProfile } from "@corely/contracts";
import type { StaffRepositoryPort } from "../application/ports/staff-repository.port";
import { StaffOperationsLookup } from "../application/staff-operations-lookup";

const scope = { tenantId: "tenant", workspaceId: "workspace" };
const profile = (id: string, fields: Partial<StaffProfile> = {}): StaffProfile =>
  StaffProfileSchema.parse({
    id,
    workspaceId: scope.workspaceId,
    displayName: id,
    version: 1,
    archivedAt: null,
    createdAt: "2027-01-04T09:00:00.000Z",
    updatedAt: "2027-01-04T09:00:00.000Z",
    ...fields,
  });
const lookup = (profiles: StaffProfile[]) =>
  new StaffOperationsLookup({ list: async () => profiles } as unknown as StaffRepositoryPort);

describe("StaffOperationsLookup.reportsOf", () => {
  it("returns current direct reports only, with no personal details", async () => {
    const staff = lookup([
      profile("lead"),
      profile("direct", { managerStaffId: "lead" }),
      profile("indirect", { managerStaffId: "direct" }),
      profile("former", { managerStaffId: "lead", archivedAt: "2027-01-03T09:00:00.000Z" }),
      profile("other-team", { managerStaffId: "someone-else" }),
      profile("unmanaged"),
    ]);
    expect(await staff.reportsOf(scope, "lead")).toEqual([
      { id: "direct", displayName: "direct", archivedAt: null },
    ]);
    expect(await staff.reportsOf(scope, "unmanaged")).toEqual([]);
  });
});
