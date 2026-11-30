import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  InvoiceAppointmentDaySchema,
  InvoiceAppointmentDraftSchema,
  InvoiceAppointmentParamsSchema,
  InvoiceAppointmentSuggestionInputSchema,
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
import { InvoiceAppointmentDraftUseCase } from "../../application/use-cases/invoice-appointment-draft.usecase";

@Controller("invoices/appointment-drafts")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("invoices")
@RequirePermission("sales.invoices.manage")
export class InvoiceAppointmentDraftController {
  constructor(private readonly drafts: InvoiceAppointmentDraftUseCase) {}

  @Get("sources")
  @Header("Cache-Control", "private, no-store")
  list(@Query("day") day: unknown, @Req() request: Request) {
    const parsed = InvoiceAppointmentDaySchema.safeParse(day);
    if (!parsed.success) {
      throw new BadRequestException("Choose a valid appointment date.");
    }
    return this.respond(this.drafts.list(parsed.data, buildUseCaseContext(request)));
  }

  @Post(":appointmentId")
  create(
    @Param("appointmentId") appointmentId: string,
    @Body() body: unknown,
    @Req() request: Request
  ) {
    const id = InvoiceAppointmentParamsSchema.safeParse(appointmentId);
    const input = InvoiceAppointmentDraftSchema.safeParse(body);
    const key = resolveIdempotencyKey(request);
    if (!id.success || !input.success || !key || !/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
      throw new BadRequestException("Invalid appointment draft or request key.");
    }
    return this.respond(this.drafts.create(id.data, input.data, key, buildUseCaseContext(request)));
  }

  @Post(":appointmentId/suggest")
  suggest(
    @Param("appointmentId") appointmentId: string,
    @Body() body: unknown,
    @Req() request: Request
  ) {
    const id = InvoiceAppointmentParamsSchema.safeParse(appointmentId);
    const input = InvoiceAppointmentSuggestionInputSchema.safeParse(body);
    if (!id.success || !input.success) {
      throw new BadRequestException("Invalid appointment suggestion request.");
    }
    return this.respond(this.drafts.suggest(id.data, input.data, buildUseCaseContext(request)));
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
