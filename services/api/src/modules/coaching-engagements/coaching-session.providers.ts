import { CoachingBookingHolds } from "../booking/public";
import { PaidCoachingPrepAccess } from "./application/paid-coaching-prep-access";
import type { Provider } from "@nestjs/common";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type OutboxPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { NestLoggerAdapter } from "../../shared/adapters/logger/nest-logger.adapter";
import { PrismaCoachingEngagementRepositoryAdapter } from "./infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { CoachingArtifactService } from "./infrastructure/documents/coaching-artifact.service";
import { GetCoachingPrepFormUseCase } from "./application/use-cases/get-coaching-prep-form.usecase";
import { SubmitCoachingPrepFormUseCase } from "./application/use-cases/submit-coaching-prep-form.usecase";
import { CompleteCoachingSessionUseCase } from "./application/use-cases/complete-coaching-session.usecase";
import { GetCoachingDebriefFormUseCase } from "./application/use-cases/get-coaching-debrief-form.usecase";
import { SubmitCoachingDebriefUseCase } from "./application/use-cases/submit-coaching-debrief.usecase";

import { CoachingBookingCheckoutStore } from "./infrastructure/persist/coaching-booking-checkout.store";

export const sessionProviders: Provider[] = [
  {
    provide: GetCoachingPrepFormUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      logger: NestLoggerAdapter,
      prepAccess: PaidCoachingPrepAccess
    ) => new GetCoachingPrepFormUseCase({ logger, repo, prepAccess }),
    inject: [PrismaCoachingEngagementRepositoryAdapter, NestLoggerAdapter, PaidCoachingPrepAccess],
  },
  {
    provide: SubmitCoachingPrepFormUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      artifactService: CoachingArtifactService,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      outbox: OutboxPort,
      uow: UnitOfWorkPort,
      logger: NestLoggerAdapter,
      prepAccess: PaidCoachingPrepAccess,
      privateStorage: ExtKvPort
    ) =>
      new SubmitCoachingPrepFormUseCase({
        privateStorage,
        prepAccess,
        logger,
        repo,
        artifactService,
        idGenerator,
        clock,
        audit,
        outbox,
        uow,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      CoachingArtifactService,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      OUTBOX_PORT,
      UNIT_OF_WORK,
      NestLoggerAdapter,
      PaidCoachingPrepAccess,
      EXT_KV_PORT,
    ],
  },
  {
    provide: CompleteCoachingSessionUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      privateStorage: ExtKvPort,
      checkouts: CoachingBookingCheckoutStore,
      bookings: CoachingBookingHolds,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      outbox: OutboxPort,
      uow: UnitOfWorkPort,
      logger: NestLoggerAdapter
    ) =>
      new CompleteCoachingSessionUseCase({
        logger,
        repo,
        privateStorage,
        checkouts,
        bookings,
        idGenerator,
        clock,
        audit,
        outbox,
        uow,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      EXT_KV_PORT,
      CoachingBookingCheckoutStore,
      CoachingBookingHolds,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      OUTBOX_PORT,
      UNIT_OF_WORK,
      NestLoggerAdapter,
    ],
  },
  {
    provide: GetCoachingDebriefFormUseCase,
    useFactory: (repo: PrismaCoachingEngagementRepositoryAdapter, logger: NestLoggerAdapter) =>
      new GetCoachingDebriefFormUseCase({ logger, repo }),
    inject: [PrismaCoachingEngagementRepositoryAdapter, NestLoggerAdapter],
  },
  {
    provide: SubmitCoachingDebriefUseCase,
    useFactory: (
      repo: PrismaCoachingEngagementRepositoryAdapter,
      artifactService: CoachingArtifactService,
      idGenerator: IdGeneratorPort,
      clock: ClockPort,
      audit: AuditPort,
      outbox: OutboxPort,
      uow: UnitOfWorkPort,
      logger: NestLoggerAdapter,
      checkouts: CoachingBookingCheckoutStore,
      privateStorage: ExtKvPort
    ) =>
      new SubmitCoachingDebriefUseCase({
        checkouts,
        privateStorage,
        logger,
        repo,
        artifactService,
        idGenerator,
        clock,
        audit,
        outbox,
        uow,
      }),
    inject: [
      PrismaCoachingEngagementRepositoryAdapter,
      CoachingArtifactService,
      ID_GENERATOR_TOKEN,
      CLOCK_PORT_TOKEN,
      AUDIT_PORT,
      OUTBOX_PORT,
      UNIT_OF_WORK,
      NestLoggerAdapter,
      CoachingBookingCheckoutStore,
      EXT_KV_PORT,
    ],
  },
];
