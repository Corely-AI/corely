import { z } from "zod";
import { ShiftsExpectedVersionSchema, ShiftsStaffIdSchema } from "./common.schema";

/**
 * Whether published rosters constrain Booking for staff-linked resources.
 * `NONE` (default): Booking keeps People availability only. `PUBLISHED_SHIFTS`: staff-linked
 * resources are reservable only inside the latest published shifts (intersected with People).
 * Draft rosters never affect reservable slots under either policy.
 */
export const ShiftsBookingConstraintSchema = z.enum(["NONE", "PUBLISHED_SHIFTS"]);

/** Workspace Shifts settings (one ext.kv document). `version` guards concurrent updates. */
export const ShiftsSettingsSchema = z
  .object({
    version: z.number().int().positive(),
    bookingConstraint: ShiftsBookingConstraintSchema,
    updatedAt: z.string().datetime().nullable(),
    updatedByUserId: z.string().min(1).nullable(),
  })
  .strict();

export const UpdateShiftsSettingsSchema = z
  .object({
    version: ShiftsExpectedVersionSchema,
    bookingConstraint: ShiftsBookingConstraintSchema,
  })
  .strict();

/** A Booking commitment (booking or hold) of a staff-linked resource outside published shifts. */
export const ShiftsBookingExceptionSchema = z
  .object({
    staffId: ShiftsStaffIdSchema,
    staffDisplayName: z.string(),
    commitmentId: z.string().min(1),
    kind: z.enum(["booking", "hold"]),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
  })
  .strict();

/**
 * Manager exceptions for one period: Booking facts only (no customer data). Listing an exception
 * never cancels or changes the commitment.
 */
export const ShiftsBookingExceptionListSchema = z
  .object({
    periodId: z.string().uuid(),
    publishedVersion: z.number().int().positive().nullable(),
    bookingConstraint: ShiftsBookingConstraintSchema,
    evaluatedAt: z.string().datetime(),
    items: z.array(ShiftsBookingExceptionSchema),
    truncated: z.boolean(),
  })
  .strict();

export const SHIFTS_BOOKING_EXCEPTIONS_MAX = 200;

export type ShiftsBookingConstraint = z.infer<typeof ShiftsBookingConstraintSchema>;
export type ShiftsSettings = z.infer<typeof ShiftsSettingsSchema>;
export type UpdateShiftsSettings = z.infer<typeof UpdateShiftsSettingsSchema>;
export type ShiftsBookingException = z.infer<typeof ShiftsBookingExceptionSchema>;
export type ShiftsBookingExceptionList = z.infer<typeof ShiftsBookingExceptionListSchema>;
