import { z } from "zod";
import { ASSETS_LIMITS, AssetsExpectedVersionSchema, AssetsLocalDateSchema } from "./common.schema";
import { EquipmentConditionSchema } from "./equipment.schema";

/** People staff profile id. People ids are opaque strings, not guaranteed UUIDs. */
export const CustodianStaffIdSchema = z.string().trim().min(1).max(160);
/** Operational request id (Requests module); a link only, never proof of delivery. */
export const CustodyRequestIdSchema = z.string().trim().min(1).max(160);

const note = z.string().trim().min(1).max(ASSETS_LIMITS.noteMax).nullable();

/**
 * One period during which a staff member holds an item. Custody is exclusive: an item has at
 * most one `ACTIVE` assignment. A returned assignment is never reopened or deleted.
 */
export const CustodyAssignmentSchema = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
    equipmentId: z.string().uuid(),
    staffId: CustodianStaffIdSchema,
    status: z.enum(["ACTIVE", "RETURNED"]),
    /** When custody took effect, as recorded by the authorized user. */
    assignedAt: z.string().datetime(),
    conditionAtHandover: EquipmentConditionSchema,
    expectedReturnDate: AssetsLocalDateSchema.nullable(),
    requestId: CustodyRequestIdSchema.nullable(),
    note,
    /** The assignment this one took over from in a direct handover. */
    handedOverFromId: z.string().uuid().nullable(),
    /** Set only by the custodian's own account. */
    acknowledgedAt: z.string().datetime().nullable(),
    returnedAt: z.string().datetime().nullable(),
    conditionAtReturn: EquipmentConditionSchema.nullable(),
    returnNote: note,
    recordedByUserId: z.string().min(1),
    returnRecordedByUserId: z.string().min(1).nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

/** The only personnel data custody views expose: a name and whether the profile is archived. */
export const CustodianSchema = z
  .object({
    staffId: CustodianStaffIdSchema,
    /** `null` when People no longer returns the profile. */
    displayName: z.string().nullable(),
    departed: z.boolean(),
  })
  .strict();

export const CustodyEquipmentSummarySchema = z
  .object({
    id: z.string().uuid(),
    assetTag: z.string(),
    name: z.string(),
    archivedAt: z.string().datetime().nullable(),
  })
  .strict();

export const CustodyAssignmentViewSchema = CustodyAssignmentSchema.omit({
  recordedByUserId: true,
  returnRecordedByUserId: true,
}).extend({
  custodian: CustodianSchema,
  equipment: CustodyEquipmentSummarySchema,
  /** True when the signed-in account is the custodian and may acknowledge. */
  mine: z.boolean(),
});

export const CustodyAccessSchema = z.object({ canManage: z.boolean() }).strict();

/** Current holder and earlier custody periods of one item, newest first. */
export const EquipmentCustodySchema = z
  .object({
    current: CustodyAssignmentViewSchema.nullable(),
    past: z.array(CustodyAssignmentViewSchema),
    access: CustodyAccessSchema,
  })
  .strict();

const effectiveAt = z.string().datetime();
const handoverFields = {
  condition: EquipmentConditionSchema,
  expectedReturnDate: AssetsLocalDateSchema.nullable().default(null),
  requestId: CustodyRequestIdSchema.nullable().default(null),
  note: note.default(null),
};

export const AssignCustodySchema = z
  .object({ staffId: CustodianStaffIdSchema, assignedAt: effectiveAt, ...handoverFields })
  .strict();
/** Ends the current assignment and starts the next one at the same instant. */
export const HandoverCustodySchema = z
  .object({
    version: AssetsExpectedVersionSchema,
    toStaffId: CustodianStaffIdSchema,
    effectiveAt,
    ...handoverFields,
  })
  .strict();
export const ReturnCustodySchema = z
  .object({
    version: AssetsExpectedVersionSchema,
    returnedAt: effectiveAt,
    condition: EquipmentConditionSchema,
    note: note.default(null),
  })
  .strict();
export const AcknowledgeCustodySchema = z.object({ version: AssetsExpectedVersionSchema }).strict();

export const ListCustodyQuerySchema = z
  .object({
    state: z.enum(["active", "returned", "all"]).default("active"),
    /** Only assignments whose custodian's staff profile is archived. */
    departed: z.enum(["true", "false"]).optional(),
    staffId: CustodianStaffIdSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(ASSETS_LIMITS.pageSizeMax).default(25),
  })
  .strict();
export const CustodyListSchema = z
  .object({
    items: z.array(CustodyAssignmentViewSchema),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    /** Items still held by staff whose profile is archived, regardless of the filter. */
    outstandingFromDeparted: z.number().int().nonnegative(),
    access: CustodyAccessSchema,
  })
  .strict();

/** The signed-in person's own items. `staffLinked` is false without an active staff profile. */
export const MyCustodySchema = z
  .object({ staffLinked: z.boolean(), items: z.array(CustodyAssignmentViewSchema) })
  .strict();

export const CustodyStaffOptionsSchema = z
  .object({
    items: z.array(z.object({ staffId: CustodianStaffIdSchema, displayName: z.string() }).strict()),
  })
  .strict();

export type CustodyAssignment = z.infer<typeof CustodyAssignmentSchema>;
export type Custodian = z.infer<typeof CustodianSchema>;
export type CustodyAssignmentView = z.infer<typeof CustodyAssignmentViewSchema>;
export type EquipmentCustody = z.infer<typeof EquipmentCustodySchema>;
export type AssignCustody = z.infer<typeof AssignCustodySchema>;
export type HandoverCustody = z.infer<typeof HandoverCustodySchema>;
export type ReturnCustody = z.infer<typeof ReturnCustodySchema>;
export type ListCustodyQuery = z.infer<typeof ListCustodyQuerySchema>;
export type CustodyList = z.infer<typeof CustodyListSchema>;
export type MyCustody = z.infer<typeof MyCustodySchema>;
export type CustodyStaffOptions = z.infer<typeof CustodyStaffOptionsSchema>;
