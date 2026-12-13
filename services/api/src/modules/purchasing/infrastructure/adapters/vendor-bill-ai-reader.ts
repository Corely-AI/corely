import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { EnvService } from "@corely/config";
import { VendorBillSuggestionFieldSchema, type VendorBillSuggestion } from "@corely/contracts";
import { PromptRegistry } from "@corely/prompts";
import { Injectable } from "@nestjs/common";
import { generateObject, type LanguageModel } from "ai";
import { z } from "zod";
import { buildPromptContext } from "../../../../shared/prompts/prompt-context";
import { PromptUsageLogger } from "../../../../shared/prompts/prompt-usage.logger";
import { normalizeBillSuggestion } from "../../application/vendor-bill-xml-suggestions";

const promptId = "purchasing.read_supplier_invoice";
const output = z.object({
  suggestions: z.array(
    z.object({
      field: VendorBillSuggestionFieldSchema,
      value: z.string(),
      evidence: z.string(),
      uncertain: z.boolean(),
    })
  ),
});

@Injectable()
export class VendorBillAiReader {
  constructor(
    private readonly env: EnvService,
    private readonly prompts: PromptRegistry,
    private readonly usage: PromptUsageLogger
  ) {}

  private get apiKey() {
    return this.env.AI_MODEL_PROVIDER === "anthropic"
      ? this.env.ANTHROPIC_API_KEY
      : this.env.OPENAI_API_KEY;
  }

  get available() {
    return Boolean(this.apiKey);
  }

  async read(input: { bytes: Buffer; contentType: string; tenantId: string; userId: string }) {
    const { bytes, contentType, tenantId, userId } = input;
    const prompt = this.prompts.render(
      promptId,
      buildPromptContext({ env: this.env, tenantId }),
      {}
    );
    this.usage.logUsage({
      promptId: prompt.promptId,
      promptVersion: prompt.promptVersion,
      promptHash: prompt.promptHash,
      modelId: this.env.AI_MODEL_ID,
      provider: this.env.AI_MODEL_PROVIDER,
      tenantId,
      userId,
      purpose: promptId,
    });
    const { object } = await generateObject({
      model: this.model(),
      schema: output,
      instructions: prompt.content,
      messages: [
        {
          role: "user",
          content: [{ type: "file", data: bytes, mediaType: contentType, filename: "invoice" }],
        },
      ],
      abortSignal: AbortSignal.timeout(45_000),
      maxRetries: 0,
    });
    const found = new Map<VendorBillSuggestion["field"], VendorBillSuggestion>();
    for (const candidate of object.suggestions.slice(0, 20)) {
      const { field } = candidate;
      const value = normalizeBillSuggestion(field, candidate.value);
      const evidence = candidate.evidence.trim().replace(/\s+/gu, " ").slice(0, 240);
      if (value && evidence && !/\p{Cc}/u.test(evidence)) {
        const previous = found.get(field);
        found.set(
          field,
          previous
            ? { ...previous, uncertain: previous.uncertain || previous.value !== value }
            : { ...candidate, value, evidence }
        );
      }
    }
    return [...found.values()];
  }

  protected model(): LanguageModel {
    return this.env.AI_MODEL_PROVIDER === "anthropic"
      ? createAnthropic({ apiKey: this.apiKey })(this.env.AI_MODEL_ID)
      : createOpenAI({ apiKey: this.apiKey })(this.env.AI_MODEL_ID);
  }
}
