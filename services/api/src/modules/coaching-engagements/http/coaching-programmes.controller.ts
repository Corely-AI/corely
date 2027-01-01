import { Body, Controller, Param, Post, Req, UseGuards } from "@nestjs/common";
import { ScheduleCoachingProgrammeSessionInputSchema } from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/public";
import { buildUseCaseContext } from "@/shared/http/usecase-mappers";
import type { ContextAwareRequest } from "@/shared/request-context";
import { CoachingProgrammes } from "../application/coaching-programmes";
import { toCoachingSessionDto } from "../application/mappers/coaching-dto.mapper";

@Controller("coaching-engagements/:engagementId/programme-sessions")
@UseGuards(AuthGuard, RbacGuard)
export class CoachingProgrammesController {
  constructor(private readonly programmes: CoachingProgrammes) {}

  @Post()
  @RequirePermission("coaching.sessions.manage")
  async schedule(
    @Param("engagementId") engagementId: string,
    @Body() body: unknown,
    @Req() req: ContextAwareRequest
  ) {
    const input = ScheduleCoachingProgrammeSessionInputSchema.parse({
      ...(body as object),
      engagementId,
    });
    const session = await this.programmes.scheduleOne(input, buildUseCaseContext(req));
    return { session: toCoachingSessionDto(session) };
  }
}
