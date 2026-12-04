import type { Provider } from "@nestjs/common";
import { CRM_IMPORT_REPOSITORY } from "./application/ports/crm-import-repository.port";
import { CRM_IMPORT_SALES_RECORDS } from "./application/ports/crm-import-sales-records.port";
import { ExtKvCrmImportRepository } from "./infrastructure/prisma/ext-kv-crm-import.repository";
import { PrismaCrmImportSalesRecords } from "./infrastructure/prisma/prisma-crm-import-sales-records";
import { CrmImportService } from "./application/services/crm-import.service";
import { CrmImportRunnerService } from "./application/services/crm-import-runner.service";
import { CrmImportRowsService } from "./application/services/crm-import-rows.service";
import { CrmImportValuesService } from "./application/services/crm-import-values.service";
import { CrmImportAccessService } from "./application/services/crm-import-access.service";
export const CRM_IMPORT_PROVIDERS: Provider[] = [
  { provide: CRM_IMPORT_REPOSITORY, useClass: ExtKvCrmImportRepository },
  { provide: CRM_IMPORT_SALES_RECORDS, useClass: PrismaCrmImportSalesRecords },
  CrmImportService,
  CrmImportRunnerService,
  CrmImportRowsService,
  CrmImportValuesService,
  CrmImportAccessService,
];
