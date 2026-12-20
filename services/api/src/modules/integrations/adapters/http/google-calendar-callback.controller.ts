import { Controller, Get, Query, Res } from "@nestjs/common";
import { MEETING_GOOGLE_RESULT_PARAM, MEETING_GOOGLE_TICKET_PARAM } from "@corely/contracts";
import type { Response } from "express";
import { GoogleCalendarConnection } from "../../infrastructure/oauth/google-calendar-connection";

@Controller("integrations/google-calendar")
export class GoogleCalendarCallbackController {
  constructor(private readonly google: GoogleCalendarConnection) {}

  @Get("callback")
  callback(
    @Query("state") state: unknown,
    @Query("code") code: unknown,
    @Res() response: Response
  ) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    try {
      const { destination, ticket } = this.google.callback(
        typeof state === "string" ? state : undefined,
        typeof code === "string" ? code : undefined
      );
      destination.hash = new URLSearchParams(
        ticket
          ? { [MEETING_GOOGLE_TICKET_PARAM]: ticket }
          : { [MEETING_GOOGLE_RESULT_PARAM]: "cancelled" }
      ).toString();
      response.redirect(303, destination.toString());
    } catch {
      response
        .status(400)
        .send("Google connection expired. Return to the appointment to try again.");
    }
  }
}
