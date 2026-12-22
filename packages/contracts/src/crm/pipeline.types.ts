import { z } from "zod";

export const PipelineStageSchema = z.object({
  id: z.string(),
  name: z.string(),
  orderIndex: z.number().int(),
  isClosedStage: z.boolean(),
  isRetired: z.boolean().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
  probability: z.number().int().min(0).max(100).optional(),
});

export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const PipelineConfigSchema = z.object({
  stages: z.array(PipelineStageSchema),
});

export type PipelineConfig = z.infer<typeof PipelineConfigSchema>;

export const ReorderDealSchema = z
  .object({
    stageId: z.string().min(1),
    beforeDealId: z.string().min(1).nullable(),
    afterDealId: z.string().min(1).optional(),
    expectedVersion: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1).max(200),
  })
  .refine(({ beforeDealId, afterDealId }) => beforeDealId === null || afterDealId === undefined, {
    message: "Choose only one destination deal.",
  });
export type ReorderDeal = z.infer<typeof ReorderDealSchema>;

const DealBoardColumnTotalsSchema = z.object({
  count: z.number().int().nonnegative(),
  currencies: z.array(
    z.object({ currency: z.string(), amountCents: z.number(), weightedAmountCents: z.number() })
  ),
});

export const DealBoardTotalsSchema = z.object({
  filtered: z.literal(true).optional(),
  stages: z.array(DealBoardColumnTotalsSchema.extend({ stageId: z.string() })),
});
export type DealBoardTotals = z.infer<typeof DealBoardTotalsSchema>;

export const DealBoardOwnerTotalsSchema = z.object({
  filtered: z.literal(true).optional(),
  owners: z.array(DealBoardColumnTotalsSchema.extend({ ownerUserId: z.string().nullable() })),
});
export type DealBoardOwnerTotals = z.infer<typeof DealBoardOwnerTotalsSchema>;

export const DEFAULT_DEAL_PIPELINE_ID = "default";
export const CRM_PIPELINE_CONFLICT_CODES = {
  destinationRequired: "Crm:PipelineDestinationRequired",
  version: "Crm:PipelineVersionConflict",
  openDeals: "Crm:PipelineHasOpenDeals",
} as const;
export const DealPipelineIdSchema = z.string().min(1).max(120);

export const DealPipelineSchema = PipelineConfigSchema.extend({
  id: DealPipelineIdSchema,
  name: z.string(),
  description: z.string().nullable(),
  version: z.number().int().nonnegative(),
  isArchived: z.boolean(),
  usesDefaultStages: z.literal(true).optional(),
});

export const ListDealPipelinesOutputSchema = z.object({
  items: z.array(DealPipelineSchema),
});

const EditableStageSchema = PipelineStageSchema.pick({ color: true, probability: true }).extend({
  id: DealPipelineIdSchema.refine((id) => id !== "won" && id !== "lost"),
  name: z.string().trim().min(1).max(80),
});

const PipelineFieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  stages: z
    .array(EditableStageSchema)
    .min(1)
    .max(30)
    .refine(
      (stages) => new Set(stages.map(({ id }) => id)).size === stages.length,
      "Stage IDs must be unique"
    ),
});

export const CreateDealPipelineSchema = PipelineFieldsSchema.extend({
  idempotencyKey: z.string().min(1).max(200),
});

export const UpdateDealPipelineSchema = PipelineFieldsSchema.extend({
  expectedVersion: z.number().int().nonnegative(),
  isArchived: z.boolean().optional(),
  destinationStageId: DealPipelineIdSchema.optional(),
});

export type DealPipeline = z.infer<typeof DealPipelineSchema>;
export type CreateDealPipeline = z.infer<typeof CreateDealPipelineSchema>;
export type UpdateDealPipeline = z.infer<typeof UpdateDealPipelineSchema>;

// Default pipeline stages for new tenants
export const DEFAULT_PIPELINE_STAGES: PipelineStage[] = [
  { id: "lead", name: "Discovery", orderIndex: 0, isClosedStage: false },
  { id: "qualified", name: "Qualified", orderIndex: 1, isClosedStage: false },
  { id: "proposal", name: "Proposal", orderIndex: 2, isClosedStage: false },
  { id: "negotiation", name: "Negotiation", orderIndex: 3, isClosedStage: false },
  { id: "won", name: "Won", orderIndex: 4, isClosedStage: true },
  { id: "lost", name: "Lost", orderIndex: 5, isClosedStage: true },
];
