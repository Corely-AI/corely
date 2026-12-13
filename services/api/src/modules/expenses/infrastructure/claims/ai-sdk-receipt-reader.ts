import { Injectable } from "@nestjs/common";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { EnvService } from "@corely/config";
import { EXPENSE_CLAIM_CATEGORIES } from "@corely/contracts";
import { PromptRegistry } from "@corely/prompts";
import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import { buildPromptContext } from "../../../../shared/prompts/prompt-context";
import { PromptUsageLogger } from "../../../../shared/prompts/prompt-usage.logger";
import { ReceiptReaderPort } from "../../application/claims/receipt-reader.port";
import type { RawReceiptReading } from "../../domain/claims/receipt-reading";

const PROMPT_ID = "expenses.read_receipt";
const PROMPT_VERSION = "v1";
const TIMEOUT_MS = 45_000;

// Limits on length and content are checked afterwards; providers support few schema constraints.
const printed = z.object({
  value: z.string().nullable(),
  evidence: z.string().nullable(),
  certain: z.boolean(),
});
const outputSchema = z.object({
  isReceipt: z.boolean(),
  merchant: printed,
  date: printed,
  total: printed,
  currency: z.string().nullable(),
  category: z.enum(EXPENSE_CLAIM_CATEGORIES).nullable(),
});

/** Sends one receipt to the configured provider. The model gets no tools and no other data. */
@Injectable()
export class AiSdkReceiptReader extends ReceiptReaderPort {
  constructor(
    private readonly env: EnvService,
    private readonly prompts: PromptRegistry,
    private readonly usage: PromptUsageLogger
  ) {
    super();
  }

  private get apiKey() {
    return this.env.AI_MODEL_PROVIDER === "anthropic"
      ? this.env.ANTHROPIC_API_KEY
      : this.env.OPENAI_API_KEY;
  }

  get source() {
    const { AI_MODEL_PROVIDER: provider, AI_MODEL_ID: model } = this.env;
    return this.apiKey ? { provider, model, promptVersion: PROMPT_VERSION } : null;
  }

  async read(input: { bytes: Buffer; mediaType: string; tenantId: string; userId: string }) {
    const { bytes, mediaType, tenantId, userId } = input;
    const prompt = this.prompts.render(PROMPT_ID, buildPromptContext({ env: this.env, tenantId }), {
      CATEGORIES: EXPENSE_CLAIM_CATEGORIES.join(", "),
    });
    this.usage.logUsage({
      promptId: prompt.promptId,
      promptVersion: prompt.promptVersion,
      promptHash: prompt.promptHash,
      modelId: this.env.AI_MODEL_ID,
      provider: this.env.AI_MODEL_PROVIDER,
      tenantId,
      userId,
      purpose: PROMPT_ID,
    });
    const { object } = await generateObject({
      model: this.model(),
      schema: outputSchema,
      instructions: prompt.content,
      // A neutral file name: the original name is the employee's own text.
      messages: [
        {
          role: "user",
          content: [{ type: "file", data: bytes, mediaType, filename: "receipt" }],
        },
      ],
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return object as RawReceiptReading;
  }

  protected model(): LanguageModel {
    const { AI_MODEL_PROVIDER: provider, AI_MODEL_ID: model } = this.env;
    return provider === "anthropic"
      ? createAnthropic({ apiKey: this.apiKey })(model)
      : createOpenAI({ apiKey: this.apiKey })(model);
  }
}
