import type { CrmImportMapping } from "@corely/contracts";
export function importDuplicateIndexes(mapping: CrmImportMapping, rows: string[][]): Set<number> {
  const duplicates = new Set<number>(),
    seen = new Set<string>();
  if (mapping.match === "NONE") {
    return duplicates;
  }
  const field = { ID: "recordId", EMAIL: "email", PHONE: "phone", DOMAIN: "website" }[
    mapping.match
  ];
  const column = mapping.fields[field as keyof typeof mapping.fields];
  if (column === undefined) {
    return duplicates;
  }
  for (const [index, row] of rows.entries()) {
    let value = (row[column] ?? "").trim();
    if (mapping.match === "EMAIL") {
      value = value.toLowerCase();
    }
    if (mapping.match === "PHONE") {
      const digits = value.replace(/[^0-9]/g, "");
      value = value.startsWith("00") ? digits.slice(2) : digits;
    }
    if (mapping.match === "DOMAIN") {
      try {
        value = new URL(value.includes("://") ? value : "https://" + value).hostname
          .toLowerCase()
          .replace(/^www\./, "");
      } catch {
        value = value.toLowerCase();
      }
    }
    if (!value) {
      continue;
    }
    if (seen.has(value)) {
      duplicates.add(index);
    } else {
      seen.add(value);
    }
  }
  return duplicates;
}
