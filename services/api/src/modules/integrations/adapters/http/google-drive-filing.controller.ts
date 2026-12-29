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
import {
  DriveFilingJobIdSchema,
  DriveFilingSourceSchema,
  FileInDriveSchema,
  GoogleDriveConsentCompleteSchema,
  PreviewDriveFolderSchema,
  SaveDriveDestinationSchema,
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
import { GoogleDriveFilingService } from "../../application/google-drive-filing.service";
import { GoogleDriveConnection } from "../../infrastructure/oauth/google-drive-connection";
import { DriveFailure } from "../../infrastructure/providers/google-drive-client";

const manage = "settings.integrations.manage";
const read = "settings.integrations.read";

function actor(req: ContextAwareRequest) {
  const { tenantId, workspaceId, userId } = toAuthenticatedWorkspaceContext(req);
  if (!tenantId || !workspaceId || !userId) {
    throw new ForbiddenException("Workspace membership is required.");
  }
  return { tenantId, workspaceId, userId };
}

async function mapped<T>(result: Promise<T>) {
  try {
    return await result;
  } catch (error) {
    if (!(error instanceof DriveFailure)) {
      throw error;
    }
    const message = {
      reconnect: "Reconnect Google Drive to continue.",
      "folder-unavailable": "Choose a writable folder that is available to this connection.",
      "file-unavailable": "The original Drive file could not be read.",
      "file-moved": "The file is no longer in the selected folder.",
      "source-unavailable": "The approved original is no longer available.",
      "provider-unavailable": "Google Drive is temporarily unavailable.",
    }[error.code];
    if (error.code === "provider-unavailable") {
      throw new ServiceUnavailableException({ code: error.code, message });
    }
    throw new ConflictException({ code: error.code, message });
  }
}

@Controller("integrations/google-drive")
export class GoogleDriveCallbackController {
  constructor(private readonly connection: GoogleDriveConnection) {}

  @Get("callback")
  callback(@Query("state") state: unknown, @Query("code") code: unknown, @Res() res: Response) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      const destination = this.connection.callback(
        typeof state === "string" ? state : "",
        typeof code === "string" ? code : undefined
      );
      res.redirect(303, destination.toString());
    } catch {
      res.status(400).send("Drive consent expired. Return to workspace settings to try again.");
    }
  }
}

@Controller("integrations/google-drive")
@UseGuards(AuthGuard, RbacGuard)
@RequireAnyPermission(read, manage)
export class GoogleDriveFilingController {
  constructor(
    private readonly connection: GoogleDriveConnection,
    private readonly filing: GoogleDriveFilingService
  ) {}

  @Get("settings")
  @Header("Cache-Control", "no-store")
  settings(@Req() req: ContextAwareRequest) {
    return this.filing.settings(actor(req));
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
    const scope = actor(req);
    const { ticket, browserProof } = GoogleDriveConsentCompleteSchema.parse(raw);
    await mapped(this.connection.complete(scope, ticket, browserProof));
    return this.filing.settings(scope);
  }

  @Delete("connection")
  @RequirePermission(manage)
  async disconnect(@Req() req: ContextAwareRequest) {
    const scope = actor(req);
    await this.connection.disconnect(scope);
    return this.filing.settings(scope);
  }

  @Post("picker")
  @RequirePermission(manage)
  @Header("Cache-Control", "no-store")
  picker(@Req() req: ContextAwareRequest) {
    return mapped(this.connection.picker(actor(req)));
  }

  @Post("folder-preview")
  @RequirePermission(manage)
  async folderPreview(@Req() req: ContextAwareRequest, @Body() raw: unknown) {
    const { folderId, template } = PreviewDriveFolderSchema.parse(raw);
    const { folder, filename } = await mapped(
      this.filing.folderPreview(actor(req), folderId, template)
    );
    return { folder, filename };
  }

  @Put("destination")
  @RequirePermission(manage)
  configure(@Req() req: ContextAwareRequest, @Body() raw: unknown) {
    return mapped(this.filing.configure(actor(req), SaveDriveDestinationSchema.parse(raw)));
  }

  @Get("sources/:kind/:id")
  @Header("Cache-Control", "no-store")
  history(@Req() req: ContextAwareRequest, @Param() params: Record<string, string>) {
    return this.filing.history(actor(req), DriveFilingSourceSchema.parse(params));
  }

  @Get("sources/:kind/:id/preview")
  @Header("Cache-Control", "no-store")
  preview(@Req() req: ContextAwareRequest, @Param() params: Record<string, string>) {
    return mapped(this.filing.preview(actor(req), DriveFilingSourceSchema.parse(params)));
  }

  @Post("sources/:kind/:id")
  file(
    @Req() req: ContextAwareRequest,
    @Param() params: Record<string, string>,
    @Body() raw: unknown
  ) {
    return mapped(
      this.filing.request(
        actor(req),
        DriveFilingSourceSchema.parse(params),
        FileInDriveSchema.parse(raw)
      )
    );
  }

  @Post("sources/:kind/:id/jobs/:jobId/retry")
  retry(
    @Req() req: ContextAwareRequest,
    @Param("kind") kind: string,
    @Param("id") id: string,
    @Param("jobId") jobId: string
  ) {
    return mapped(
      this.filing.retry(
        actor(req),
        DriveFilingSourceSchema.parse({ kind, id }),
        DriveFilingJobIdSchema.parse(jobId)
      )
    );
  }

  @Post("sources/:kind/:id/jobs/:jobId/verify")
  verify(
    @Req() req: ContextAwareRequest,
    @Param("kind") kind: string,
    @Param("id") id: string,
    @Param("jobId") jobId: string
  ) {
    return this.filing.verify(
      actor(req),
      DriveFilingSourceSchema.parse({ kind, id }),
      DriveFilingJobIdSchema.parse(jobId)
    );
  }
}
