import { z } from "zod";
import { TimeFreshnessSchema, TimeMonthSchema, TimeSyncErrorSchema } from "./working-time.schema";

const id = z.string().trim().min(1).max(160);
const instant = z.string().datetime();

/** Allow-listed Clockify API hosts. Regional prefixes follow the public Clockify API documentation. */
export const ClockifyRegionSchema = z.enum(["global", "euc1", "use2", "euw2", "apse2"]);
export type ClockifyRegion = z.infer<typeof ClockifyRegionSchema>;
export const CLOCKIFY_API_BASE_URLS: Readonly<Record<ClockifyRegion, string>> = {
  global: "https://api.clockify.me/api",
  euc1: "https://euc1.clockify.me/api",
  use2: "https://use2.clockify.me/api",
  euw2: "https://euw2.clockify.me/api",
  apse2: "https://apse2.clockify.me/api",
};

export const ClockifyWorkspaceIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,64}$/, "Expected a Clockify workspace ID");

/** The API key is write-only: it is accepted here and never returned. */
export const SaveClockifyConnectionSchema = z
  .object({
    displayName: z.string().trim().max(120).nullable().default(null),
    clockifyWorkspaceId: ClockifyWorkspaceIdSchema,
    region: ClockifyRegionSchema,
    apiKey: z.string().trim().min(8).max(200).optional(),
  })
  .strict();
export type SaveClockifyConnection = z.infer<typeof SaveClockifyConnectionSchema>;

export const TimeSourceConnectionSchema = z.object({
  id,
  status: z.enum(["active", "invalid", "disabled"]),
  displayName: z.string().nullable(),
  clockifyWorkspaceId: z.string(),
  region: ClockifyRegionSchema,
  hasSecret: z.boolean(),
  updatedAt: instant,
});
export type TimeSourceConnection = z.infer<typeof TimeSourceConnectionSchema>;

export const ClockifyUserSchema = z.object({
  id,
  name: z.string(),
  email: z.string().nullable(),
  status: z.string().nullable(),
});
export type ClockifyUser = z.infer<typeof ClockifyUserSchema>;

export const ClockifyUsersResultSchema = z.object({
  items: z.array(ClockifyUserSchema),
  error: TimeSyncErrorSchema.nullable(),
});
export type ClockifyUsersResult = z.infer<typeof ClockifyUsersResultSchema>;

export const TimeStaffLinkSchema = z
  .object({
    staffId: id,
    provider: z.literal("clockify"),
    providerUserId: id,
    providerUserName: z.string().max(200).nullable(),
    linkedAt: instant,
    linkedBy: id,
  })
  .strict();
export type TimeStaffLink = z.infer<typeof TimeStaffLinkSchema>;

export const SetTimeStaffLinkSchema = z
  .object({
    providerUserId: id.nullable(),
    providerUserName: z.string().trim().max(200).nullable().default(null),
  })
  .strict();
export type SetTimeStaffLink = z.infer<typeof SetTimeStaffLinkSchema>;

export const TimeStaffLinkResultSchema = z.object({
  staffId: id,
  link: TimeStaffLinkSchema.nullable(),
});
export type TimeStaffLinkResult = z.infer<typeof TimeStaffLinkResultSchema>;

export const SyncTimeSourceSchema = z.object({ month: TimeMonthSchema.optional() }).strict();
export type SyncTimeSource = z.infer<typeof SyncTimeSourceSchema>;

export const TimeSyncResultSchema = z.object({
  status: z.enum(["completed", "partial", "failed"]),
  error: TimeSyncErrorSchema.nullable(),
  windowFrom: instant,
  windowTo: instant,
  usersRead: z.number().int().nonnegative(),
  usersSkipped: z.number().int().nonnegative(),
  created: z.number().int().nonnegative(),
  revised: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  restored: z.number().int().nonnegative(),
  unsupported: z.number().int().nonnegative(),
  finishedAt: instant,
});
export type TimeSyncResult = z.infer<typeof TimeSyncResultSchema>;

export const TestTimeSourceResultSchema = z.object({
  ok: z.boolean(),
  error: TimeSyncErrorSchema.nullable(),
  userCount: z.number().int().nonnegative().nullable(),
});
export type TestTimeSourceResult = z.infer<typeof TestTimeSourceResultSchema>;

export const TimeSourceViewSchema = z.object({
  connection: TimeSourceConnectionSchema.nullable(),
  freshness: TimeFreshnessSchema,
  lastSync: TimeSyncResultSchema.nullable(),
  staff: z.array(
    z.object({ staffId: id, displayName: z.string(), link: TimeStaffLinkSchema.nullable() })
  ),
});
export type TimeSourceView = z.infer<typeof TimeSourceViewSchema>;
