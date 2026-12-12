import type { CustodyAssignment, CustodyAssignmentView, Equipment } from "@corely/contracts";
import type { OperationalStaff } from "../../people/public";

export type StaffDirectory = ReadonlyMap<string, OperationalStaff>;

/** The only personnel data Assets shows: a name and whether the profile is archived. */
export function custodianOf(
  assignment: CustodyAssignment,
  profile: OperationalStaff | null | undefined
) {
  return {
    staffId: assignment.staffId,
    displayName: profile?.displayName ?? null,
    departed: !profile || Boolean(profile.archivedAt),
  };
}

export function equipmentSummary(equipment: Equipment) {
  return {
    id: equipment.id,
    assetTag: equipment.assetTag,
    name: equipment.name,
    archivedAt: equipment.archivedAt,
  };
}

/** One custody period for display, without the accounts that recorded it. */
export function custodyView(
  assignment: CustodyAssignment,
  equipment: ReadonlyMap<string, Equipment>,
  directory: StaffDirectory,
  ownStaffIds: ReadonlySet<string>
): CustodyAssignmentView[] {
  const item = equipment.get(assignment.equipmentId);
  if (!item) {
    return [];
  }
  const { recordedByUserId, returnRecordedByUserId, ...rest } = assignment;
  void [recordedByUserId, returnRecordedByUserId];
  return [
    {
      ...rest,
      custodian: custodianOf(assignment, directory.get(assignment.staffId)),
      equipment: equipmentSummary(item),
      mine: ownStaffIds.has(assignment.staffId),
    },
  ];
}
