import { CrmOperationalReportController } from "./adapters/http/crm-operational-report.controller";
import { CrmCalendarController } from "./adapters/http/crm-calendar.controller";
import { CrmCustomFieldsController } from "./adapters/http/crm-custom-fields.controller";
import { CrmSearchController, CrmFavoritesController } from "./adapters/http/crm-search.controller";
import { CrmExportsController } from "./adapters/http/crm-exports.controller";
import { CrmImportsController } from "./adapters/http/crm-imports.controller";
import { CrmIdentitiesController } from "./adapters/http/crm-identities.controller";
import {
  CrmSegmentsController,
  CrmSuppressionsController,
} from "./adapters/http/crm-audience.controller";
import { type Type } from "@nestjs/common";
import { CrmNotesController } from "./adapters/http/crm-notes.controller";
import { DealViewsController } from "./adapters/http/deal-views.controller";
import { DealPipelinesController } from "./adapters/http/deal-pipelines.controller";
import { LeadsController } from "./adapters/http/leads.controller";
import { DealsHttpController } from "./adapters/http/deals.controller";
import {
  ActivitiesHttpController,
  TimelineHttpController,
} from "./adapters/http/activities.controller";
import {
  CommunicationsHttpController,
  CommunicationsWebhookController,
} from "./adapters/http/communications.controller";
import { ChannelsHttpController } from "./adapters/http/channels.controller";
import { SequencesInternalController } from "./adapters/http/sequences-internal.controller";
import { SequencesHttpController } from "./adapters/http/sequences.controller";
import { AccountsHttpController } from "./adapters/http/accounts.controller";
import { CrmAiHttpController } from "./adapters/http/crm-ai.controller";
import { ChannelTemplatesHttpController } from "./adapters/http/channel-templates.controller";

export const CRM_HTTP_CONTROLLERS: Type<unknown>[] = [
  CrmOperationalReportController,
  CrmCalendarController,
  CrmCustomFieldsController,
  CrmImportsController,
  CrmExportsController,
  CrmSearchController,
  CrmFavoritesController,
  CrmNotesController,
  CrmIdentitiesController,
  CrmSegmentsController,
  CrmSuppressionsController,
  DealViewsController,
  DealsHttpController,
  DealPipelinesController,
  ActivitiesHttpController,
  TimelineHttpController,
  CommunicationsHttpController,
  CommunicationsWebhookController,
  ChannelsHttpController,
  LeadsController,
  SequencesInternalController,
  SequencesHttpController,
  AccountsHttpController,
  CrmAiHttpController,
  ChannelTemplatesHttpController,
];
