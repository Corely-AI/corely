import { Inject, Injectable } from "@nestjs/common";
import {
  CrmOperationalReportSchema,
  CrmReportQuerySchema,
  type CrmReportQuery,
} from "@corely/contracts";
import { ConflictError, type UseCaseContext } from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { CRM_REPORT_QUERY_PORT, type CrmReportQueryPort } from "../ports/crm-report-query.port";
import { DealPipelineService } from "../deal-pipeline.service";
import { CrmJobAccessService } from "./crm-job-access.service";
@Injectable()
export class CrmOperationalReportService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly pipelines: DealPipelineService,
    @Inject(CRM_REPORT_QUERY_PORT) private readonly queries: CrmReportQueryPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}
  async report(raw: CrmReportQuery, ctx: UseCaseContext) {
    const query = CrmReportQuerySchema.parse(raw);
    const required = ["crm.reports.read", "crm.deals.read", "crm.activities.read"];
    const actor = await this.access.assert(ctx, required);
    const pipeline = await this.pipelines.getById(actor.tenantId, query.pipelineId);
    const data = await this.queries.report(actor.tenantId, query, this.clock.now());
    if (
      (await this.pipelines.getById(actor.tenantId, query.pipelineId)).version !== pipeline.version
    ) {
      throw new ConflictError("Pipeline changed; reload the report");
    }
    await this.access.assert(ctx, required);
    const stages = data.stages.map((stage) => ({
      ...stage,
      name: pipeline.stages.find((item) => item.id === stage.id)?.name || stage.id,
    }));
    const sourceVersion = stableDigest({
      query,
      totals: data.totals,
      currencies: data.currencies,
      stages,
      inactive: data.inactiveDeals.map((source) => ({
        id: source.dealId,
        version: source.sourceVersion,
      })),
      pipelineVersion: pipeline.version,
    });
    return CrmOperationalReportSchema.parse({
      ...data,
      stages,
      sourceVersion,
      pipelineName: pipeline.name,
      pipelineVersion: pipeline.version,
    });
  }
}
