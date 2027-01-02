import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { MAX_PROGRESS_DRAFT_ENTRIES, type InitiativeProgressDraft } from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { PromptRegistry } from "@corely/prompts";
import { AI_TEXT_PORT, type AiTextPort } from "../../../../shared/ai/ai-text.port";
import { buildPromptContext } from "../../../../shared/prompts/prompt-context";
import {
  countTasks,
  InitiativeTasksUseCase,
  InitiativesUseCase,
} from "../../../initiatives/public";
import { TenantEntitlementService } from "../../../platform/public";
import { factForModel, offeredFacts, progressFacts } from "../policies/initiative-progress-facts";
import { selectedOrdinals } from "../policies/selected-ordinals";

/**
 * PROJ-03: drafts a progress summary of one initiative for its reader. The model only chooses
 * which facts to mention, from states, dates and counts. The facts are what Initiatives and Tasks
 * let this reader see, and they are read again before they are returned. Nothing is written.
 */
@Injectable()
export class DraftInitiativeProgressUseCase {
  constructor(
    @Inject(InitiativesUseCase) private readonly initiatives: Pick<InitiativesUseCase, "detail">,
    @Inject(InitiativeTasksUseCase) private readonly tasks: Pick<InitiativeTasksUseCase, "list">,
    @Inject(AI_TEXT_PORT) private readonly model: AiTextPort,
    @Inject(TenantEntitlementService)
    private readonly apps: Pick<TenantEntitlementService, "isAppEnabled">,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly prompts: PromptRegistry,
    private readonly env: EnvService
  ) {}

  async execute(initiativeId: string, ctx: UseCaseContext): Promise<InitiativeProgressDraft> {
    const { tenantId } = ctx;
    if (!tenantId) {
      throw new ForbiddenException("Workspace membership required");
    }
    // Throws for an initiative the caller may not read, before anything reaches the model.
    const facts = offeredFacts((await this.read(initiativeId, ctx)).facts);
    if (!(await this.apps.isAppEnabled(tenantId, "ai-copilot"))) {
      return { status: "unavailable" };
    }
    if (!facts.length) {
      return { status: "insufficient" };
    }
    let raw: string;
    try {
      raw = await this.model.generateText({
        systemPrompt: this.prompts.render(
          "initiatives.copilot.progress",
          buildPromptContext({ env: this.env, tenantId }),
          {}
        ).content,
        userPrompt: JSON.stringify({ facts: facts.map(factForModel) }),
        temperature: 0,
        maxOutputTokens: 96,
      });
    } catch {
      return { status: "unavailable" };
    }
    const order = selectedOrdinals(raw, facts.length, MAX_PROGRESS_DRAFT_ENTRIES);
    if (!order.length) {
      return { status: "insufficient" };
    }
    if (!(await this.apps.isAppEnabled(tenantId, "ai-copilot"))) {
      return { status: "unavailable" };
    }
    const entries = order.map((ordinal) => facts[ordinal - 1]);
    const current = await this.read(initiativeId, ctx);
    const stored = new Set(current.facts.map((fact) => JSON.stringify(fact)));
    if (!entries.every((entry) => stored.has(JSON.stringify(entry)))) {
      return { status: "changed" };
    }
    const { milestones, work, checkedAt } = current;
    return {
      status: "drafted",
      checkedAt,
      timezone: work.timezone,
      milestones: milestones.length,
      reached: milestones.filter(({ reachedAt }) => reachedAt !== null).length,
      tasks: work.available ? countTasks(work.items) : null,
      hidden: work.available ? work.hidden.reduce((sum, { count }) => sum + count, 0) : 0,
      entries,
    };
  }

  private async read(initiativeId: string, ctx: UseCaseContext) {
    const now = this.clock.now();
    const { milestones } = await this.initiatives.detail(initiativeId, ctx);
    const work = await this.tasks.list(initiativeId, ctx);
    return {
      milestones,
      work,
      checkedAt: now.toISOString(),
      facts: progressFacts({ milestones }, work, now),
    };
  }
}
