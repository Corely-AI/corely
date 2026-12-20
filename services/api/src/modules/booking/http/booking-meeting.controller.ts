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
  BookingMeetingOutputSchema,
  CompleteMeetingGoogleConnectionInputSchema,
  SaveBookingMeetingSchema,
  StartMeetingGoogleConnectionOutputSchema,
} from "@corely/contracts";
import { RequireTenant } from "@corely/kernel";
import type { Request } from "express";
import { buildUseCaseContext } from "../../../shared/http/usecase-mappers";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { BookingMeetings } from "../application/use-cases/booking-meetings";

@Controller("booking/bookings/:id/meeting")
@UseGuards(AuthGuard)
@RequireTenant()
export class BookingMeetingController {
  constructor(private readonly meetings: BookingMeetings) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(@Req() req: Request, @Param("id") id: string) {
    return BookingMeetingOutputSchema.parse(await this.meetings.get(id, buildUseCaseContext(req)));
  }

  @Put()
  @Header("Cache-Control", "private, no-store")
  async save(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = SaveBookingMeetingSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Choose a provider or enter an HTTPS meeting link.");
    }
    return BookingMeetingOutputSchema.parse(
      await this.meetings.save(id, input.data, buildUseCaseContext(req))
    );
  }

  @Post("google/start")
  @Header("Cache-Control", "private, no-store")
  async start(@Req() req: Request, @Param("id") id: string) {
    return StartMeetingGoogleConnectionOutputSchema.parse(
      await this.meetings.startGoogle(id, buildUseCaseContext(req))
    );
  }

  @Post("google/complete")
  @Header("Cache-Control", "private, no-store")
  async complete(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const input = CompleteMeetingGoogleConnectionInputSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Google connection expired. Start again.");
    }
    return BookingMeetingOutputSchema.parse(
      await this.meetings.completeGoogle(
        id,
        buildUseCaseContext(req),
        input.data.ticket,
        input.data.browserProof
      )
    );
  }
}
