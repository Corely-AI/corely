import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ListFinanceInboxInputSchema, ListFinanceRegisterInputSchema } from "@corely/contracts";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../identity/adapters/http/cli-session.guard";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { ListFinanceInbox } from "../application/list-finance-inbox";

@Controller("finance-inbox")
export class FinanceInboxController {
  constructor(private readonly inbox: ListFinanceInbox) {}

  @Get()
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "private, no-store")
  list(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    const parsed = ListFinanceInboxInputSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map(({ message }) => message));
    }
    return this.inbox.execute(parsed.data, toAuthenticatedWorkspaceContext(req));
  }

  @Get("register")
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "private, no-store")
  register(@Query() query: unknown, @Req() req: ContextAwareRequest) {
    const parsed = ListFinanceRegisterInputSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map(({ message }) => message));
    }
    return this.inbox.register(parsed.data, toAuthenticatedWorkspaceContext(req));
  }
}
