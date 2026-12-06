import { Body, Controller, Delete, Get, Header, Param, Put, Req, UseGuards } from "@nestjs/common";
import { SavePaidCoachingPolicySchema } from "@corely/contracts";
import { RequireTenant } from "@corely/kernel";
import type { Request } from "express";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { ManagePaidCoachingServiceUseCase } from "../application/use-cases/paid-coaching-service.usecase";

@Controller("booking/services/:id/paid-coaching")
@UseGuards(AuthGuard)
@RequireTenant()
export class PaidCoachingServiceController {
  constructor(private readonly services: ManagePaidCoachingServiceUseCase) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(@Req() request: Request, @Param("id") id: string) {
    return { policy: await this.services.get(buildUseCaseContext(request), id) };
  }

  @Delete()
  @Header("Cache-Control", "private, no-store")
  async restoreStandard(@Req() request: Request, @Param("id") id: string) {
    return { policy: await this.services.restoreStandard(buildUseCaseContext(request), id) };
  }

  @Put()
  @Header("Cache-Control", "private, no-store")
  async put(@Req() request: Request, @Param("id") id: string, @Body() body: unknown) {
    const policy = SavePaidCoachingPolicySchema.parse(body);
    return { policy: await this.services.put(buildUseCaseContext(request), id, policy) };
  }
}
