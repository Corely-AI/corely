import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  InvoiceTimeCommandSchema,
  InvoiceTimeMonthSchema,
  type InvoiceTimeCommand,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import type { Request } from "express";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import {
  buildUseCaseContext,
  resolveIdempotencyKey,
} from "../../../../shared/http/usecase-mappers";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { InvoiceTimeUseCase } from "../../application/use-cases/invoice-time.usecase";

@Controller("invoices/time/tracker")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("invoices")
export class InvoiceTimeController {
  constructor(private readonly time: InvoiceTimeUseCase) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("sales.invoices.manage")
  list(@Query("month") month: unknown, @Req() request: Request) {
    const parsed = InvoiceTimeMonthSchema.optional().safeParse(month);
    if (!parsed.success) {
      throw new BadRequestException("Choose a valid month.");
    }
    return this.respond(this.time.get(parsed.data, buildUseCaseContext(request)));
  }

  @Post()
  @RequirePermission("sales.invoices.manage")
  command(@Body() body: unknown, @Req() request: Request) {
    const parsed = InvoiceTimeCommandSchema.safeParse(body);
    const key = resolveIdempotencyKey(request);
    if (!parsed.success || !key || key.length > 100) {
      throw new BadRequestException("Invalid time billing request or request key.");
    }
    return this.respond(
      this.time.command(parsed.data as InvoiceTimeCommand, key, buildUseCaseContext(request))
    );
  }

  private async respond<T>(work: Promise<T>) {
    try {
      return await work;
    } catch (error) {
      if (error instanceof UseCaseError) {
        throw toHttpException(error);
      }
      throw error;
    }
  }
}
