import { Module } from "@nestjs/common";
import { DataModule } from "@corely/data";
import { KernelModule } from "../../shared/kernel/kernel.module";
import { PrismaTenantTimeZoneAdapter } from "../../shared/infrastructure/time/prisma-tenant-timezone.adapter";
import { IdentityModule } from "../identity/identity.module";
import { IntegrationsModule } from "../integrations/integrations.module";
import { PeopleModule } from "../people/people.module";
import { PlatformModule } from "../platform/platform.module";
import { TimeController } from "./adapters/http/time.controller";
import { TimeSourcesController } from "./adapters/http/time-sources.controller";
import { TimeAccessService } from "./application/time-access.service";
import { TimeCorrectionsUseCase } from "./application/time-corrections.usecase";
import { TimeRecordsUseCase } from "./application/time-records.usecase";
import { TimeSourcesUseCase } from "./application/time-sources.usecase";
import { TimeSyncUseCase } from "./application/time-sync.usecase";
import { CLOCKIFY_CLIENT } from "./application/ports/clockify-client.port";
import { TIME_REPOSITORY } from "./application/ports/time-repository.port";
import { TIME_SOURCE_CONNECTION } from "./application/ports/time-source-connection.port";
import { TIME_ZONE_LOOKUP } from "./application/ports/time-timezone.port";
import { ClockifyHttpClient } from "./infrastructure/clockify/clockify-http.client";
import { ExtTimeRepositoryAdapter } from "./infrastructure/ext-time-repository.adapter";
import { IntegrationsTimeConnectionAdapter } from "./infrastructure/integrations-time-connection.adapter";
import { TenantTimeZoneLookupAdapter } from "./infrastructure/tenant-time-zone-lookup.adapter";

@Module({
  imports: [
    DataModule,
    KernelModule,
    IdentityModule,
    PlatformModule,
    PeopleModule,
    IntegrationsModule,
  ],
  controllers: [TimeController, TimeSourcesController],
  providers: [
    TimeAccessService,
    TimeRecordsUseCase,
    TimeCorrectionsUseCase,
    TimeSourcesUseCase,
    TimeSyncUseCase,
    ExtTimeRepositoryAdapter,
    IntegrationsTimeConnectionAdapter,
    PrismaTenantTimeZoneAdapter,
    TenantTimeZoneLookupAdapter,
    { provide: TIME_REPOSITORY, useExisting: ExtTimeRepositoryAdapter },
    { provide: TIME_SOURCE_CONNECTION, useExisting: IntegrationsTimeConnectionAdapter },
    { provide: TIME_ZONE_LOOKUP, useExisting: TenantTimeZoneLookupAdapter },
    { provide: CLOCKIFY_CLIENT, useFactory: () => new ClockifyHttpClient() },
  ],
  exports: [TimeRecordsUseCase],
})
export class TimeModule {}
