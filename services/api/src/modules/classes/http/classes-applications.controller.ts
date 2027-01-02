import { Body, Controller, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import {
  ApproveApplicationInputSchema,
  CreateApplicationInputSchema,
} from "@corely/contracts/classes";
import { buildUseCaseContext, resolveIdempotencyKey } from "../../../shared/http/usecase-mappers";
import { CreateApplicationUseCase } from "../application/use-cases/create-application.usecase";
import { ApproveApplicationUseCase } from "../application/use-cases/approve-application.usecase";
import { toEnrollmentDto } from "./mappers/classes.mappers";
import { AuthGuard, RbacGuard, RequirePermission } from "../../identity";
import { EntitlementGuard, RequireApp } from "../../platform";

/**
 * Applications to a class group and their approval.
 * These routes take a web sign-in only: without `CliSessionGuard`, a CLI session token is refused
 * here whatever the ingress forwards.
 */
@Controller("classes")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("classes")
export class ClassesApplicationsController {
  constructor(
    private readonly createApplicationUseCase: CreateApplicationUseCase,
    private readonly approveApplicationUseCase: ApproveApplicationUseCase
  ) {}

  @Post("class-groups/:id/applications")
  @RequirePermission("classes.enrollment.manage")
  async createApplication(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = CreateApplicationInputSchema.parse(body);
    const ctx = buildUseCaseContext(req);
    const enrollment = await this.createApplicationUseCase.execute(
      {
        ...input,
        classGroupId: id,
        idempotencyKey: resolveIdempotencyKey(req) ?? input.idempotencyKey,
      },
      ctx
    );

    return {
      enrollment: toEnrollmentDto(enrollment),
    };
  }

  @Post("enrollments/:id/approve")
  @RequirePermission("classes.enrollment.manage")
  async approveApplication(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = ApproveApplicationInputSchema.parse(body);
    const ctx = buildUseCaseContext(req);
    const enrollment = await this.approveApplicationUseCase.execute(
      {
        ...input,
        enrollmentId: id,
        idempotencyKey: resolveIdempotencyKey(req) ?? input.idempotencyKey,
      },
      ctx
    );

    return {
      enrollment: toEnrollmentDto(enrollment),
    };
  }
}
