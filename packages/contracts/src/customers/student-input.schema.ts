import { z } from "zod";
import { CreateCustomerInputSchema } from "./create-customer.schema";
import { UpdateCustomerInputSchema } from "./update-customer.schema";

/**
 * A student is a person. The student routes skip the customer creation policy, so they refuse
 * the fields that describe an organization instead of dropping them without notice.
 */
export const CreateStudentInputSchema = CreateCustomerInputSchema.extend({
  kind: z.literal("INDIVIDUAL").optional(),
  organizationName: z.undefined().optional(),
  industry: z.null().optional(),
  vatId: z.undefined().optional(),
});

/** An update may also clear these fields with `null`. */
export const UpdateStudentPatchSchema = UpdateCustomerInputSchema.shape.patch.extend({
  kind: z.literal("INDIVIDUAL").optional(),
  organizationName: z.null().optional(),
  industry: z.null().optional(),
  vatId: z.null().optional(),
});

export type CreateStudentInput = z.infer<typeof CreateStudentInputSchema>;
export type UpdateStudentPatch = z.infer<typeof UpdateStudentPatchSchema>;
