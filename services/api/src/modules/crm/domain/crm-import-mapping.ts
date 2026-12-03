import type { CrmImportDestination, CrmImportMapping } from "@corely/contracts";
const common = [
  "recordId",
  "displayName",
  "email",
  "phone",
  "website",
  "notes",
  "tags",
  "lifecycleStatus",
];
const fields: Record<CrmImportDestination, readonly string[]> = {
  PEOPLE: [...common, "firstName", "lastName", "jobTitle", "department", "birthday", "companyId"],
  COMPANIES: [...common, "organizationName", "industry", "vatId"],
  LEADS: ["recordId", "firstName", "lastName", "companyName", "email", "phone", "notes"],
  DEALS: [
    "recordId",
    "title",
    "partyId",
    "currency",
    "amount",
    "probability",
    "expectedCloseDate",
    "stageId",
    "pipelineId",
    "notes",
    "tags",
  ],
};
export const importDestinationFields = (destination: CrmImportDestination) => fields[destination];
export function validateImportMapping(
  destination: CrmImportDestination,
  mapping: CrmImportMapping,
  columnCount: number
) {
  const entries = Object.entries(mapping.fields);
  if (
    !entries.length ||
    entries.some(
      ([field, index]) => !fields[destination].includes(field) || index >= columnCount
    ) ||
    Object.values(mapping.customFields).some((index) => index >= columnCount)
  ) {
    throw new Error("Map valid columns to fields of the selected destination");
  }
  if (
    (destination === "LEADS" || destination === "DEALS") &&
    Object.keys(mapping.customFields).length
  ) {
    throw new Error("Custom field mapping is currently available for People and Companies");
  }
  const matchField = { ID: "recordId", EMAIL: "email", PHONE: "phone", DOMAIN: "website" } as const;
  if (mapping.match !== "NONE" && mapping.fields[matchField[mapping.match]] === undefined) {
    throw new Error("Map the field used by the selected matching strategy");
  }
  if (mapping.match === "NONE" && mapping.duplicates !== "CREATE") {
    throw new Error("Choose matching before skipping or updating duplicates");
  }
  if (mapping.match === "DOMAIN" && destination !== "COMPANIES") {
    throw new Error("Domain matching is available for Companies");
  }
  if (destination === "DEALS" && !["NONE", "ID"].includes(mapping.match)) {
    throw new Error("Match Deals by record ID");
  }
  if (
    ["PEOPLE", "COMPANIES"].includes(destination) &&
    mapping.fields.displayName === undefined &&
    mapping.duplicates === "CREATE"
  ) {
    throw new Error("Map a name for new identities");
  }
  if (
    destination === "DEALS" &&
    mapping.duplicates === "CREATE" &&
    (mapping.fields.title === undefined || mapping.fields.partyId === undefined)
  ) {
    throw new Error("Map a title and Party ID for new Deals");
  }
}
