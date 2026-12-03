import { Inject, Injectable } from "@nestjs/common";
import {
  DEFAULT_PIPELINE_STAGES,
  type PipelineConfig,
  type PipelineStage,
} from "@corely/contracts";
import { type TransactionContext } from "@corely/kernel";
import { DEAL_REPO_PORT, type DealRepoPort } from "./ports/deal-repository.port";

@Injectable()
export class DealPipelineService {
  constructor(@Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort) {}

  async get(tenantId: string, tx?: TransactionContext): Promise<PipelineConfig> {
    const saved = await this.deals.findPipeline(tenantId, tx);
    if (!saved?.stages.length) {
      return { stages: DEFAULT_PIPELINE_STAGES };
    }

    const stages = new Map<string, PipelineStage>(saved.stages.map((stage) => [stage.id, stage]));
    for (const outcome of DEFAULT_PIPELINE_STAGES.filter((stage) => stage.isClosedStage)) {
      const savedOutcome = stages.get(outcome.id);
      stages.set(outcome.id, { ...(savedOutcome ?? outcome), isClosedStage: true });
    }
    return { stages: [...stages.values()].sort((a, b) => a.orderIndex - b.orderIndex) };
  }
}
