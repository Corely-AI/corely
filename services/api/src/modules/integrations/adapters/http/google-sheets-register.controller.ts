import {
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import {
  RegisterSheetInputSchema,
  SheetConfigureSchema,
  SheetPublishSchema,
  SheetSourceSchema,
  WorkbookIdSchema,
} from "@corely/contracts";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import {
  RbacGuard,
  RequireAnyPermission,
  RequirePermission,
} from "../../../identity/adapters/http/rbac.guard";
import { GoogleSheetsRegisterService } from "../../application/google-sheets-register.service";
import { GoogleSheetsConnection } from "../../infrastructure/oauth/google-sheets-connection";
import { SheetFailure } from "../../infrastructure/providers/google-sheets-client";

const manage = "settings.integrations.manage";
const read = "settings.integrations.read";
const completion = z
  .object({ ticket: z.string().max(8192), browserProof: z.string().max(256) })
  .strict();
function actor(req: ContextAwareRequest) {
  const { tenantId, workspaceId, userId } = toAuthenticatedWorkspaceContext(req);
  if (!tenantId || !workspaceId || !userId)
    throw new ForbiddenException("Workspace membership is required.");
  return { tenantId, workspaceId, userId };
}

async function mapped<T>(result: Promise<T>) {
  try {
    return await result;
  } catch (error) {
    if (!(error instanceof SheetFailure)) throw error;
    if (error.code === "provider-unavailable")
      throw new ServiceUnavailableException({
        code: error.code,
        message: "Google Sheets is temporarily unavailable.",
      });
    throw new ConflictException({
      code: error.code,
      message: "Check the Google Sheets connection, mapping or record preview.",
    });
  }
}

@Controller("integrations/google-sheets")
export class GoogleSheetsCallbackController {
  constructor(private readonly connection: GoogleSheetsConnection) {}

  @Get("callback")
  callback(@Query("state") state: unknown, @Query("code") code: unknown, @Res() res: Response) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      res.redirect(
        303,
        this.connection
          .callback(
            typeof state === "string" ? state : "",
            typeof code === "string" ? code : undefined
          )
          .toString()
      );
    } catch {
      res.status(400).send("Sheets consent expired. Return to workspace settings to try again.");
    }
  }
}

@Controller("integrations/google-sheets")
@UseGuards(AuthGuard, RbacGuard)
@RequireAnyPermission(read, manage)
export class GoogleSheetsRegisterController {
  constructor(
    private readonly connection: GoogleSheetsConnection,
    private readonly register: GoogleSheetsRegisterService
  ) {}

  @Get("settings")
  @Header("Cache-Control", "no-store")
  settings(@Req() req: ContextAwareRequest) {
    return this.register.settings(actor(req));
  }

  @Post("consent")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  start(@Req() req: ContextAwareRequest) {
    return this.connection.start(actor(req));
  }

  @Post("consent/complete")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  async complete(@Req() req: ContextAwareRequest, @Body() raw: unknown) {
    const { ticket, browserProof } = completion.parse(raw);
    const scope = actor(req);
    await mapped(this.connection.complete(scope, ticket, browserProof));
    return this.register.settings(scope);
  }

  @Delete("connection")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  async disconnect(@Req() req: ContextAwareRequest) {
    const scope = actor(req);
    await this.connection.disconnect(scope);
    return this.register.settings(scope);
  }

  @Post("picker")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  picker(@Req() req: ContextAwareRequest) {
    return mapped(this.connection.picker(actor(req)));
  }

  @Get("workbook/:id")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  workbook(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    return mapped(this.register.inspect(actor(req), WorkbookIdSchema.parse(id)));
  }

  @Post("headers")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  async headers(@Req() req: ContextAwareRequest, @Body() raw: unknown) {
    const { headers, headersVersion, workbook, tab } = await mapped(
      this.register.headers(actor(req), RegisterSheetInputSchema.strict().parse(raw))
    );
    return { headers, headersVersion, workbook, tab };
  }

  @Put("mapping")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  configure(@Req() req: ContextAwareRequest, @Body() raw: unknown) {
    return mapped(this.register.configure(actor(req), SheetConfigureSchema.parse(raw)));
  }

  @Get("sources/:kind/:id")
  @Header("Cache-Control", "no-store")
  history(@Req() req: ContextAwareRequest, @Param() params: Record<string, string>) {
    return this.register.history(actor(req), SheetSourceSchema.parse(params));
  }

  @Get("sources/:kind/:id/preview")
  @Header("Cache-Control", "no-store")
  preview(@Req() req: ContextAwareRequest, @Param() params: Record<string, string>) {
    return mapped(this.register.preview(actor(req), SheetSourceSchema.parse(params)));
  }

  @Post("sources/:kind/:id")
  publish(
    @Req() req: ContextAwareRequest,
    @Param() params: Record<string, string>,
    @Body() raw: unknown
  ) {
    return mapped(
      this.register.publish(
        actor(req),
        SheetSourceSchema.parse(params),
        SheetPublishSchema.parse(raw)
      )
    );
  }
}
