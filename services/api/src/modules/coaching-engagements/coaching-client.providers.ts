import type { Provider } from "@nestjs/common";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@corely/kernel";
import { CoachingBookingHolds } from "../booking/public";
import { PaidCoachingPrepAccess } from "./application/paid-coaching-prep-access";
import { GetCoachingClientHistoryUseCase } from "./application/use-cases/get-coaching-client-history.usecase";
import { CoachingArtifactService } from "./infrastructure/documents/coaching-artifact.service";
import { CoachingBookingCheckoutStore } from "./infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingClientHistoryAdapter } from "./infrastructure/persist/prisma-coaching-client-history.adapter";
import { PrismaCoachingEngagementRepositoryAdapter } from "./infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { AI_TEXT_PORT } from "../../shared/ai/ai-text.port";
import { AiSdkTextAdapter } from "../../shared/ai/ai-sdk-text.adapter";
import { ClientCoachingAssistant } from "./application/client-coaching-assistant";
import { CoachingProgrammes } from "./application/coaching-programmes";
import { CoachingTranslations } from "./application/coaching-translations";
import { CoachingProgrammesController } from "./http/coaching-programmes.controller";
import { CoachingTranslationsController } from "./http/coaching-translations.controller";
import {
  PublicCoachingTranslationsController,
  SessionCoachingTranslationsController,
} from "./http/public-coaching-translations.controller";
import { CoachingTranslationStore } from "./infrastructure/persist/coaching-translation.store";

export const clientControllers = [
  CoachingProgrammesController,
  CoachingTranslationsController,
  PublicCoachingTranslationsController,
  SessionCoachingTranslationsController,
];

export const clientProviders: Provider[] = [
  CoachingProgrammes,
  {
    provide: GetCoachingClientHistoryUseCase,
    useFactory: (repository: PrismaCoachingClientHistoryAdapter, clock: ClockPort) =>
      new GetCoachingClientHistoryUseCase(repository, clock),
    inject: [PrismaCoachingClientHistoryAdapter, CLOCK_PORT_TOKEN],
  },
  {
    provide: PaidCoachingPrepAccess,
    useFactory: (
      checkouts: CoachingBookingCheckoutStore,
      bookings: CoachingBookingHolds,
      repository: PrismaCoachingEngagementRepositoryAdapter,
      artifacts: CoachingArtifactService
    ) => new PaidCoachingPrepAccess(checkouts, bookings, repository, artifacts),
    inject: [
      CoachingBookingCheckoutStore,
      CoachingBookingHolds,
      PrismaCoachingEngagementRepositoryAdapter,
      CoachingArtifactService,
    ],
  },
  ClientCoachingAssistant,
  CoachingTranslationStore,
  CoachingTranslations,
  AiSdkTextAdapter,
  { provide: AI_TEXT_PORT, useExisting: AiSdkTextAdapter },
];
