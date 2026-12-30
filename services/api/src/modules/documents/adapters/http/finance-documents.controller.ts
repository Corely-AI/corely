import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { z } from "zod";
import {
  FinanceDocumentListQuerySchema,
  FinanceDocumentSourceSchema,
  FinanceSupportingDocumentUploadSchema,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity/adapters/http/cli-session.guard";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { FinanceDocumentsCatalog } from "../../application/finance-documents-catalog";

const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9._:-]+$/);

function actor(req: ContextAwareRequest) {
  const ctx = toAuthenticatedWorkspaceContext(req);
  if (!ctx.tenantId || !ctx.workspaceId || !ctx.userId) {
    throw new ForbiddenException("Select an authorized workspace");
  }
  return { ...ctx, tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, userId: ctx.userId };
}

async function mapped<T>(result: Promise<T>) {
  try {
    return await result;
  } catch (error) {
    throw error instanceof UseCaseError ? toHttpException(error) : error;
  }
}

@Controller("finance/documents")
export class FinanceDocumentsController {
  constructor(private readonly catalog: FinanceDocumentsCatalog) {}

  @Get()
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "no-store")
  list(@Req() req: ContextAwareRequest, @Query() query: unknown) {
    return mapped(this.catalog.list(actor(req), FinanceDocumentListQuerySchema.parse(query)));
  }

  @Get(":source/:id")
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "no-store")
  detail(@Req() req: ContextAwareRequest, @Param("source") kind: string, @Param("id") id: string) {
    return mapped(
      this.catalog.detail(actor(req), FinanceDocumentSourceSchema.parse(kind), idSchema.parse(id))
    );
  }

  @Get(":source/:id/files/:fileId")
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "no-store")
  download(
    @Req() req: ContextAwareRequest,
    @Param("source") kind: string,
    @Param("id") id: string,
    @Param("fileId") fileId: string
  ) {
    return mapped(
      this.catalog.download(
        actor(req),
        FinanceDocumentSourceSchema.parse(kind),
        idSchema.parse(id),
        idSchema.parse(fileId)
      )
    );
  }

  @Post(":source/:id/supporting-files")
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "no-store")
  attachSupportingFile(
    @Req() req: ContextAwareRequest,
    @Param("source") kind: string,
    @Param("id") id: string,
    @Body() input: unknown
  ) {
    return mapped(
      this.catalog.attachSupportingFile(
        actor(req),
        z.enum(["supplier", "expense"]).parse(kind),
        idSchema.parse(id),
        FinanceSupportingDocumentUploadSchema.parse(input)
      )
    );
  }

  @Get(":source/:id/history")
  @UseGuards(CliSessionGuard, AuthGuard)
  @Header("Cache-Control", "no-store")
  history(@Req() req: ContextAwareRequest, @Param("source") kind: string, @Param("id") id: string) {
    return mapped(
      this.catalog.recordHistory(
        actor(req),
        z.enum(["supplier", "claim"]).parse(kind),
        idSchema.parse(id)
      )
    );
  }

  @Post(":source/:id/payments/:paymentId/pdf")
  @UseGuards(AuthGuard)
  @Header("Cache-Control", "no-store")
  async paymentPdf(
    @Req() req: ContextAwareRequest,
    @Param("source") kind: string,
    @Param("id") id: string,
    @Param("paymentId") paymentId: string
  ) {
    const document = await mapped(
      this.catalog.generatePaymentPdf(
        actor(req),
        FinanceDocumentSourceSchema.parse(kind),
        idSchema.parse(id),
        idSchema.parse(paymentId)
      )
    );
    if (!document) {
      throw new NotFoundException("Payment PDF unavailable");
    }
    return document;
  }
}
