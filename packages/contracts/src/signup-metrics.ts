import { z } from "zod";

// Untrusted browser counters. Only the server audit event verifies a signup.
export const SignupMetricSchema = z
  .object({
    surface: z.enum(["landing", "web", "cash", "openbuk"]),
    stage: z.enum([
      "landing_view",
      "offer_view",
      "signup_click",
      "form_view",
      "validation_error",
      "submitted",
      "response_error",
      "network_error",
      "confirmed",
    ]),
  })
  .strict()
  .refine(({ surface, stage }) => {
    if (stage === "signup_click") {
      return surface !== "cash";
    }
    if (stage === "landing_view" || stage === "offer_view") {
      return surface === "landing";
    }
    return surface !== "landing";
  });
export type SignupMetric = z.infer<typeof SignupMetricSchema>;
