import { z } from "zod";

export const CrmRecordKindSchema = z.enum(["PEOPLE", "COMPANIES", "LEADS", "DEALS"]);
export type CrmRecordKind = z.infer<typeof CrmRecordKindSchema>;
