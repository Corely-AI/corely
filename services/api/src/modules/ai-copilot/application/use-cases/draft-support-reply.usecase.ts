import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  SupportTicketCategorySchema,
  type KnowledgeCitation,
  type SupportReplyDraft,
  type SupportTicketCategory,
} from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import { EnvService } from "@corely/config";
import { PromptRegistry } from "@corely/prompts";
import { z } from "zod";
import { AI_TEXT_PORT, type AiTextPort } from "../../../../shared/ai/ai-text.port";
import { buildPromptContext } from "../../../../shared/prompts/prompt-context";
import { SupportTicketsUseCase } from "../../../issues/public";
import { PUBLISHED_PROCEDURES, type PublishedProcedureReader } from "../../../knowledge/public";
import { TenantEntitlementService } from "../../../platform/public";
import { AnswerKnowledgeQuestionUseCase } from "./answer-knowledge-question.usecase";

const CategorySchema = z.object({ category: SupportTicketCategorySchema.nullable() }).strict();
const MAX_QUESTION = 400;

function parseCategory(raw: string): SupportTicketCategory | null {
  if (raw.length > 80) {
    return null;
  }
  try {
    const parsed = CategorySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.category : null;
  } catch {
    return null;
  }
}

/**
 * HELP-04: prepares a reviewable reply for a support agent. The model never writes policy text:
 * it only selects verbatim passages from published procedures (the existing cited-answer flow)
 * and proposes a category from a closed set. Only the ticket's title and description are sent
 * to the model; replies and internal notes are not read. Nothing is posted to the requester —
 * the agent edits and sends the reply through the normal ticket command.
 */
@Injectable()
export class DraftSupportReplyUseCase {
  constructor(
    private readonly tickets: SupportTicketsUseCase,
    private readonly answers: AnswerKnowledgeQuestionUseCase,
    @Inject(PUBLISHED_PROCEDURES)
    private readonly procedures: Pick<PublishedProcedureReader, "canRead">,
    @Inject(AI_TEXT_PORT) private readonly model: AiTextPort,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "isAppEnabled">,
    private readonly prompts: PromptRegistry,
    private readonly env: EnvService
  ) {}

  async execute(ticketId: string, ctx: UseCaseContext): Promise<SupportReplyDraft> {
    const { tenantId } = ctx;
    if (!tenantId) {
      throw new ForbiddenException("Workspace membership required");
    }
    // Agent-only and workspace-scoped; throws before any model or Knowledge call.
    const source = await this.tickets.draftSource(ticketId, ctx);
    if (!(await this.entitlements.isAppEnabled(tenantId, "ai-copilot"))) {
      return { status: "unavailable" };
    }
    const question = `${source.title}\n${source.description}`.slice(0, MAX_QUESTION).trim();
    const answer = await this.answers.execute({ question }, ctx);
    if (answer.status !== "answered") {
      return { status: answer.status };
    }
    const citations = await this.readableByRequester(answer.citations, source);
    if (!citations.length) {
      return { status: "insufficient" };
    }
    return {
      status: "drafted",
      checkedAt: answer.checkedAt,
      suggestedCategory: await this.suggestCategory(question, tenantId),
      citations,
    };
  }

  /** A draft may only quote procedures the requester is allowed to read themselves. */
  private async readableByRequester(
    citations: KnowledgeCitation[],
    source: { scope: { tenantId: string; workspaceId: string }; requesterUserId: string | null }
  ) {
    const { requesterUserId } = source;
    if (!requesterUserId) {
      return [];
    }
    const requester = { ...source.scope, userId: requesterUserId };
    const readable = new Map<string, boolean>();
    for (const id of new Set(citations.map((citation) => citation.id))) {
      readable.set(id, await this.procedures.canRead(id, requester));
    }
    return citations.filter((citation) => readable.get(citation.id));
  }

  /** Advisory only. Any model or parsing failure yields no suggestion. */
  private async suggestCategory(question: string, tenantId: string) {
    try {
      const prompt = this.prompts.render(
        "helpdesk.copilot.suggest-category",
        buildPromptContext({ env: this.env, tenantId }),
        {}
      );
      return parseCategory(
        await this.model.generateText({
          systemPrompt: prompt.content,
          userPrompt: JSON.stringify({
            categories: SupportTicketCategorySchema.options,
            ticket: question,
          }),
          temperature: 0,
          maxOutputTokens: 32,
        })
      );
    } catch {
      return null;
    }
  }
}
