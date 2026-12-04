import { Injectable } from "@nestjs/common";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { CrmImportDestination } from "@corely/contracts";
import { CrmJobAccessService } from "./crm-job-access.service";

@Injectable()
export class CrmImportAccessService {
  constructor(private readonly jobs: CrmJobAccessService) {}
  async assert(ctx: UseCaseContext, destination?: CrmImportDestination, tx?: TransactionContext) {
    const required = ["crm.imports.manage", "crm.deals.read"];
    if (destination) {
      required.push("crm.deals.manage");
      if (destination !== "LEADS") {
        required.push("party.customers.read");
      }
      if (destination === "PEOPLE" || destination === "COMPANIES") {
        required.push("party.customers.manage");
      }
    }
    return this.jobs.assert(ctx, required, tx);
  }
}
