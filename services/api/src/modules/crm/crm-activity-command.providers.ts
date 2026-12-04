import type { Provider } from "@nestjs/common";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../shared/ports/clock.port";
import { ID_GENERATOR_TOKEN, type IdGeneratorPort } from "../../shared/ports/id-generator.port";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../party/public";
import {
  ACTIVITY_REPO_PORT,
  type ActivityRepoPort,
} from "./application/ports/activity-repository.port";
import { DEAL_REPO_PORT, type DealRepoPort } from "./application/ports/deal-repository.port";
import { LEAD_REPO_PORT, type LeadRepoPort } from "./application/ports/lead-repository.port";
import { CreateActivityUseCase } from "./application/use-cases/create-activity/create-activity.usecase";
import { CompleteActivityUseCase } from "./application/use-cases/complete-activity/complete-activity.usecase";

export const CRM_ACTIVITY_COMMAND_PROVIDERS: Provider[] = [
  {
    provide: CreateActivityUseCase,
    useFactory: (
      activities: ActivityRepoPort,
      clock: ClockPort,
      ids: IdGeneratorPort,
      parties: PartyQueryPort,
      deals: DealRepoPort,
      leads: LeadRepoPort,
      commands: TransactionalIdempotencyPort,
      audit: AuditPort,
      outbox: OutboxPort
    ) =>
      new CreateActivityUseCase(
        activities,
        clock,
        ids,
        new NestLoggerAdapter(),
        parties,
        deals,
        leads,
        commands,
        audit,
        outbox
      ),
    inject: [
      ACTIVITY_REPO_PORT,
      CLOCK_PORT_TOKEN,
      ID_GENERATOR_TOKEN,
      PARTY_QUERY_PORT,
      DEAL_REPO_PORT,
      LEAD_REPO_PORT,
      TRANSACTIONAL_IDEMPOTENCY_PORT,
      AUDIT_PORT,
      OUTBOX_PORT,
    ],
  },
  {
    provide: CompleteActivityUseCase,
    useFactory: (
      activities: ActivityRepoPort,
      clock: ClockPort,
      commands: TransactionalIdempotencyPort,
      audit: AuditPort,
      outbox: OutboxPort
    ) =>
      new CompleteActivityUseCase(
        activities,
        clock,
        new NestLoggerAdapter(),
        commands,
        audit,
        outbox
      ),
    inject: [
      ACTIVITY_REPO_PORT,
      CLOCK_PORT_TOKEN,
      TRANSACTIONAL_IDEMPOTENCY_PORT,
      AUDIT_PORT,
      OUTBOX_PORT,
    ],
  },
];
