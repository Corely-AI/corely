import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  FinanceFollowUpActionSchema,
  FinanceFollowUpQuerySchema,
  FinanceFollowUpSettingsSchema,
} from "@corely/contracts";
import { z } from "zod";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { FinanceFollowUps } from "../application/finance-follow-ups";

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException(result.error.issues.map(({ message }) => message));
  }
  return result.data;
}

@Controller("finance-inbox/follow-ups")
@UseGuards(AuthGuard)
export class FinanceFollowUpsController {
  constructor(private readonly followUps: FinanceFollowUps) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    return this.followUps.list(
      parse(FinanceFollowUpQuerySchema, query),
      toAuthenticatedWorkspaceContext(req)
    );
  }

  @Put("settings")
  @Header("Cache-Control", "private, no-store")
  configure(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.followUps.configure(
      parse(FinanceFollowUpSettingsSchema, body),
      toAuthenticatedWorkspaceContext(req)
    );
  }

  @Post("actions")
  @Header("Cache-Control", "private, no-store")
  act(
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined,
    @Req() req: ContextAwareRequest
  ) {
    return this.followUps.act(
      parse(FinanceFollowUpActionSchema, body),
      parse(z.string().trim().min(1).max(128), key),
      toAuthenticatedWorkspaceContext(req)
    );
  }
}
