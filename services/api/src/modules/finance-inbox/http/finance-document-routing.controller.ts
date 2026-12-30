import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  FinanceDocumentRoutingRequestSchema,
  FinanceDocumentRoutingSourceSchema,
  FinanceDocumentTargetSchema,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { z } from "zod";
import { AuthGuard } from "../../identity";
import { toHttpException } from "../../../shared/http/usecase-error.mapper";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../shared/request-context";
import { RouteFinanceDocument } from "../application/route-finance-document";

const sourceParams = z.object({
  kind: FinanceDocumentRoutingSourceSchema,
  id: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/),
});

@Controller("finance-inbox/documents")
@UseGuards(AuthGuard)
export class FinanceDocumentRoutingController {
  constructor(private readonly routing: RouteFinanceDocument) {}

  @Get("target/:kind/:id/source")
  @Header("Cache-Control", "private, no-store")
  sourceForTarget(@Req() req: ContextAwareRequest, @Param() params: unknown) {
    const target = this.parse(FinanceDocumentTargetSchema, params);
    return this.run(() =>
      this.routing.sourceForTarget(target, toAuthenticatedWorkspaceContext(req))
    );
  }

  @Get("expense/:id/original")
  @Header("Cache-Control", "private, no-store")
  expenseOriginal(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    return this.run(() => this.routing.expenseOriginal(id, toAuthenticatedWorkspaceContext(req)));
  }

  @Get(":kind/:id/routing")
  @Header("Cache-Control", "private, no-store")
  preview(@Req() req: ContextAwareRequest, @Param() params: unknown) {
    const { kind, id } = this.parse(sourceParams, params);
    const source = { kind, id };
    return this.run(() => this.routing.preview(source, toAuthenticatedWorkspaceContext(req)));
  }

  @Post(":kind/:id/routing")
  @Header("Cache-Control", "private, no-store")
  confirm(@Req() req: ContextAwareRequest, @Param() params: unknown, @Body() body: unknown) {
    const { kind, id } = this.parse(sourceParams, params);
    const source = { kind, id };
    const input = this.parse(FinanceDocumentRoutingRequestSchema, body);
    return this.run(() =>
      this.routing.confirm(source, input, toAuthenticatedWorkspaceContext(req))
    );
  }

  @Get(":kind/:id/original")
  @Header("Cache-Control", "private, no-store")
  original(@Req() req: ContextAwareRequest, @Param() params: unknown) {
    const { kind, id } = this.parse(sourceParams, params);
    const source = { kind, id };
    return this.run(() => this.routing.original(source, toAuthenticatedWorkspaceContext(req)));
  }

  private parse<S extends z.ZodTypeAny>(schema: S, raw: unknown): z.output<S> {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map(({ message }) => message));
    }
    return parsed.data;
  }

  private async run<T>(operation: () => Promise<T>) {
    try {
      return await operation();
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}
