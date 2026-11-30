import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { EnvService } from "@corely/config";
import type { DailyWorkToolAccess } from "@corely/contracts";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { EmployeeTasksUseCase } from "../../application/employee-tasks.usecase";

@Controller("tasks/tool-lookup")
@UseGuards(AuthGuard)
export class DailyWorkToolController {
  constructor(
    private readonly tasks: EmployeeTasksUseCase,
    private readonly env: EnvService
  ) {}

  @Get("access")
  @Header("Cache-Control", "private, no-store")
  async access(@Req() req: ContextAwareRequest): Promise<DailyWorkToolAccess> {
    if (!this.env.getValue("BACKOFFICE_WEBMCP_ENABLED")) {
      return { allowed: false };
    }
    try {
      await this.tasks.authorizeToolLookup(this.workspaceContext(req));
      return { allowed: true };
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return { allowed: false };
      }
      throw error;
    }
  }

  @Post()
  @HttpCode(200)
  @Header("Cache-Control", "private, no-store")
  lookup(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    if (!this.env.getValue("BACKOFFICE_WEBMCP_ENABLED")) {
      throw new NotFoundException("Daily Work tool lookup unavailable");
    }
    return this.tasks.lookupForTool(body, this.workspaceContext(req));
  }

  private workspaceContext(req: ContextAwareRequest) {
    if (Object.keys(req.query).length > 0) {
      throw new BadRequestException("Unexpected Daily Work lookup query parameters");
    }
    if (req.publicContext) {
      throw new ForbiddenException("Private workspace context required");
    }
    return toAuthenticatedWorkspaceContext(req);
  }
}
