import type { FollowUpItem } from "@corely/contracts";
import { serializeSafeCsv } from "../../../shared/utils/safe-csv";

const header = [
  "Type",
  "Due date",
  "Overdue",
  "Asset tag",
  "Name",
  "Holder",
  "Date source",
  "Recorded at",
];

/** Formula-safe CSV; column names stay in English so saved imports keep working. */
export function followUpCsv(items: readonly FollowUpItem[]): string {
  return serializeSafeCsv([
    header,
    ...items.map((item) => [
      item.kind,
      item.dueDate,
      item.overdue ? "yes" : "no",
      item.equipment.assetTag,
      item.equipment.name,
      item.custodian?.displayName ?? "",
      `${item.source.recordType}.${item.source.field}`,
      item.source.recordedAt,
    ]),
  ]);
}
