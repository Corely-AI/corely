import type { Provider } from "@nestjs/common";
import { CRM_SEARCH_RECORDS } from "./application/ports/crm-search-records.port";
import { CRM_FAVORITES_REPOSITORY } from "./application/ports/crm-favorites-repository.port";
import { PrismaCrmSearchRecordsAdapter } from "./infrastructure/prisma/prisma-crm-search-records.adapter";
import { ExtKvCrmFavoritesRepository } from "./infrastructure/prisma/ext-kv-crm-favorites.repository";
import { CrmSearchAccessService } from "./application/services/crm-search-access.service";
import { CrmSearchService } from "./application/services/crm-search.service";
import { CrmNavigationService } from "./application/services/crm-navigation.service";
import { CrmFavoritesService } from "./application/services/crm-favorites.service";
export const CRM_SEARCH_PROVIDERS: Provider[] = [
  { provide: CRM_SEARCH_RECORDS, useClass: PrismaCrmSearchRecordsAdapter },
  { provide: CRM_FAVORITES_REPOSITORY, useClass: ExtKvCrmFavoritesRepository },
  CrmSearchAccessService,
  CrmSearchService,
  CrmNavigationService,
  CrmFavoritesService,
];
