import { z } from "zod";
import {
  FinanceDocumentRouteSchema,
  FinanceDocumentTargetSchema,
} from "./finance-document-routing.schema";
import { PaymentBatchSourceSchema } from "../shared/payment-batch.schema";

const reference = z.string().trim().min(1).max(160);
export const FinanceRuleDocumentKindSchema = z.enum(["VENDOR_BILL", "RECEIPT_DRAFT", "CLAIM"]);
export const FinanceRuleKnownPayerSchema = z.enum([
  "SUPPLIER_UNPAID",
  "PERSONAL_PAID",
  "COMPANY_PAID",
]);
export const FinanceRuleApprovalActionSchema = z.enum([
  "MANUAL",
  "REQUEST_ELIGIBLE",
  "PREPARE_DRAFT",
]);
export const FinanceRuleFollowUpSchema = z.enum([
  "OVERDUE_REVIEW",
  "SETTLEMENT",
  "SUPPLIER_CREDIT",
]);
const ruleReference = z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(100) });

export const FinanceWorkspaceRuleSchema = z
  .object({
    ...ruleReference.shape,
    enabled: z.boolean(),
    condition: z
      .object({
        documentKind: FinanceRuleDocumentKindSchema,
        payer: FinanceRuleKnownPayerSchema,
        supplierPartyId: reference.optional(),
        category: reference.optional(),
      })
      .strict()
      .refine(({ supplierPartyId, category }) => Boolean(supplierPartyId || category), {
        message: "Choose a supplier or category condition",
      }),
    suggestCategory: reference.optional(),
    onApproval: FinanceRuleApprovalActionSchema,
    followUps: z
      .array(FinanceRuleFollowUpSchema)
      .max(3)
      .refine((value) => new Set(value).size === value.length),
  })
  .strict()
  .superRefine((rule, ctx) => {
    const { documentKind, payer, supplierPartyId } = rule.condition;
    if (supplierPartyId && documentKind !== "VENDOR_BILL") {
      ctx.addIssue({
        code: "custom",
        path: ["condition", "supplierPartyId"],
        message: "Choose a supplier for a vendor bill",
      });
    }
    if (documentKind === "CLAIM" && payer !== "PERSONAL_PAID") {
      ctx.addIssue({
        code: "custom",
        path: ["condition", "payer"],
        message: "Claims require a personal payer",
      });
    }
    const payableOwner =
      (documentKind === "VENDOR_BILL" && payer === "SUPPLIER_UNPAID") || documentKind === "CLAIM";
    if (!payableOwner && rule.onApproval !== "MANUAL") {
      ctx.addIssue({
        code: "custom",
        path: ["onApproval"],
        message: "Approval actions require a supplier bill or a personal claim",
      });
    }
    if (
      rule.followUps.includes("SUPPLIER_CREDIT") &&
      (documentKind !== "VENDOR_BILL" || payer !== "SUPPLIER_UNPAID")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["followUps"],
        message: "Supplier credit follow-up requires a supplier bill",
      });
    }
  });

const ruleList = z
  .array(FinanceWorkspaceRuleSchema)
  .max(25)
  .refine((rules) => new Set(rules.map(({ id }) => id)).size === rules.length, {
    message: "Each rule must have a unique ID",
  });
export const FinanceWorkspaceRulesSchema = z
  .object({
    version: z.number().int().nonnegative(),
    enabled: z.boolean(),
    rules: ruleList,
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();
export const SaveFinanceWorkspaceRulesSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    enabled: z.boolean(),
    rules: ruleList,
  })
  .strict();

export const FinanceRuleSampleSchema = z
  .object({
    documentKind: FinanceRuleDocumentKindSchema,
    payer: FinanceDocumentRouteSchema,
    supplierPartyId: reference.optional(),
    category: reference.optional(),
  })
  .strict();
export const PreviewFinanceWorkspaceRulesSchema = z
  .object({
    sample: FinanceRuleSampleSchema,
    draft: SaveFinanceWorkspaceRulesSchema.optional(),
  })
  .strict();
export const FinanceRulePreviewSchema = z.object({
  decision: z.enum(["MATCHED", "MANUAL"]),
  reason: z.enum([
    "RULE_MATCH",
    "POLICY_PAUSED",
    "PAYER_REQUIRES_REVIEW",
    "NO_MATCH",
    "MULTIPLE_MATCHES",
  ]),
  matches: z.array(ruleReference),
  suggestion: z
    .object({
      targetKind: FinanceDocumentTargetSchema.shape.kind,
      category: reference.nullable(),
    })
    .nullable(),
  onApproval: FinanceRuleApprovalActionSchema,
  followUps: z.array(FinanceRuleFollowUpSchema),
});

export const FinanceRuleOwnerEventType = "finance.workspace-rules.owner-event";
export const FinanceRuleOwnerEventSchema = z
  .object({
    workspaceId: reference,
    actorUserId: reference,
    source: PaymentBatchSourceSchema,
    revision: reference,
    evidenceId: z.string().uuid().optional(),
    occurredAt: z.string().datetime(),
    event: z.enum(["APPROVED", "REVIEW_OVERDUE", "SETTLEMENT_RECORDED", "CREDIT_RECORDED"]),
  })
  .strict();
export const FinanceRuleOutcomeSchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    rule: ruleReference.nullable(),
    policyVersion: z.number().int().nonnegative(),
    source: PaymentBatchSourceSchema,
    event: FinanceRuleOwnerEventSchema.shape.event,
    action: z.enum([
      "MANUAL",
      "REQUEST_ELIGIBLE",
      "PREPARE_DRAFT",
      "REMIND_REVIEWER",
      "SETTLEMENT_FOLLOW_UP",
      "CREDIT_FOLLOW_UP",
    ]),
    status: z.enum(["SUCCEEDED", "SKIPPED", "FAILED"]),
    reason: z
      .enum([
        "POLICY_CHANGED",
        "NO_MATCH",
        "MANUAL_REVIEW",
        "SOURCE_CHANGED",
        "ACCESS_CHANGED",
        "HELD",
        "UNAVAILABLE",
      ])
      .nullable(),
    batchId: z.string().uuid().nullable(),
    attempts: z.number().int().positive(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export const ListFinanceRuleOutcomesSchema = z.object({ items: z.array(FinanceRuleOutcomeSchema) });

export type FinanceWorkspaceRule = z.infer<typeof FinanceWorkspaceRuleSchema>;
export type FinanceWorkspaceRules = z.infer<typeof FinanceWorkspaceRulesSchema>;
export type SaveFinanceWorkspaceRules = z.infer<typeof SaveFinanceWorkspaceRulesSchema>;
export type FinanceRuleSample = z.infer<typeof FinanceRuleSampleSchema>;
export type PreviewFinanceWorkspaceRules = z.infer<typeof PreviewFinanceWorkspaceRulesSchema>;
export type FinanceRulePreview = z.infer<typeof FinanceRulePreviewSchema>;
export type FinanceRuleOwnerEvent = z.infer<typeof FinanceRuleOwnerEventSchema>;
export type FinanceRuleOutcome = z.infer<typeof FinanceRuleOutcomeSchema>;
