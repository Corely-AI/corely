import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  FinanceRuleOutcomeSchema,
  PreviewFinanceWorkspaceRulesSchema,
  SaveFinanceWorkspaceRulesSchema,
} from "@corely/contracts";
import { type ZodType } from "zod";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { ManageFinanceWorkspaceRules } from "../application/manage-finance-workspace-rules";
import { ExecuteFinanceWorkspaceRule } from "../application/execute-finance-workspace-rule";

const parse = <T>(schema: ZodType<T>, body: unknown) => {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new BadRequestException(parsed.error.issues.map(({ message }) => message));
  }
  return parsed.data;
};

@Controller("finance-inbox/workspace-rules")
@UseGuards(AuthGuard)
export class FinanceWorkspaceRulesController {
  constructor(
    private readonly rules: ManageFinanceWorkspaceRules,
    private readonly execution: ExecuteFinanceWorkspaceRule
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  read(@Req() req: ContextAwareRequest) {
    return this.rules.read(toAuthenticatedWorkspaceContext(req));
  }

  @Put()
  @Header("Cache-Control", "private, no-store")
  save(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.rules.save(
      parse(SaveFinanceWorkspaceRulesSchema, body),
      toAuthenticatedWorkspaceContext(req)
    );
  }

  @Post("preview")
  @Header("Cache-Control", "private, no-store")
  preview(@Body() body: unknown, @Req() req: ContextAwareRequest) {
    return this.rules.preview(
      parse(PreviewFinanceWorkspaceRulesSchema, body),
      toAuthenticatedWorkspaceContext(req)
    );
  }

  @Get("outcomes")
  @Header("Cache-Control", "private, no-store")
  outcomes(@Req() req: ContextAwareRequest) {
    return this.execution.list(toAuthenticatedWorkspaceContext(req));
  }

  @Post("outcomes/:id/retry")
  @Header("Cache-Control", "private, no-store")
  retry(@Param("id") id: string, @Req() req: ContextAwareRequest) {
    return this.execution.retry(
      parse(FinanceRuleOutcomeSchema.shape.id, id),
      toAuthenticatedWorkspaceContext(req)
    );
  }
}
