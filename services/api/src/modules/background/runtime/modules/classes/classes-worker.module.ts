import { ActiveTenantQuery } from "@/modules/identity/public";
import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { MonthlyBillingRunnerService } from "./monthly-billing-runner.service";

@Module({
  imports: [DataModule],
  providers: [ActiveTenantQuery, MonthlyBillingRunnerService],
  exports: [MonthlyBillingRunnerService],
})
export class ClassesWorkerModule {}
