import { Controller, Get, Param, Query, Req, UseGuards } from "@nestjs/common";
import { CoachingClientHistoryQuerySchema } from "@corely/contracts";
import { RequireTenant } from "@corely/kernel";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { buildUseCaseContext, mapResultToHttp } from "@/shared/http/usecase-mappers";
import type { ContextAwareRequest } from "@/shared/request-context";
import { GetCoachingClientHistoryUseCase } from "../application/use-cases/get-coaching-client-history.usecase";

@Controller("coaching-engagements/clients")
@UseGuards(AuthGuard, RbacGuard)
@RequireTenant()
export class CoachingClientHistoryController {
  constructor(private readonly history: GetCoachingClientHistoryUseCase) {}

  @Get(":clientPartyId")
  @RequirePermission("coaching.engagements.read", "party.customers.read")
  async get(
    @Param("clientPartyId") clientPartyId: string,
    @Query() query: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const { page } = CoachingClientHistoryQuerySchema.parse(query);
    return mapResultToHttp(
      await this.history.execute(clientPartyId, page, buildUseCaseContext(req))
    );
  }
}
