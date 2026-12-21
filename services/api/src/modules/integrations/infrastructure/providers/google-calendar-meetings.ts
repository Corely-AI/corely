import { randomUUID } from "node:crypto";
import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { MeetingLinkSchema } from "@corely/contracts";
import { z } from "zod";
import {
  GoogleCalendarConnection,
  type GoogleCalendarAccountScope,
} from "../oauth/google-calendar-connection";

const eventsUrl = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const eventSchema = z.object({
  status: z.string().optional(),
  hangoutLink: MeetingLinkSchema.optional(),
  start: z.object({ dateTime: z.string().optional() }).optional(),
  end: z.object({ dateTime: z.string().optional() }).optional(),
  extendedProperties: z.object({ private: z.object({ corelyMeetingId: z.string() }) }).optional(),
  conferenceData: z
    .object({
      createRequest: z
        .object({ status: z.object({ statusCode: z.string() }).optional() })
        .optional(),
      entryPoints: z.array(z.object({ entryPointType: z.string(), uri: z.string() })).optional(),
    })
    .optional(),
});

type CalendarMeeting = {
  eventId: string;
  accountId: string;
  startAt: Date;
  endAt: Date;
};

/** Supplies a Meet URL via a private event on the host's calendar, with no guest invitation. */
@Injectable()
export class GoogleCalendarMeetings {
  constructor(private readonly connection: GoogleCalendarConnection) {}

  async ensure(scope: GoogleCalendarAccountScope, meeting: CalendarMeeting) {
    const token = await this.connection.accessToken(scope, meeting.accountId);
    const target = `${eventsUrl}/${encodeURIComponent(meeting.eventId)}`;
    const query = "?conferenceDataVersion=1&sendUpdates=none";
    const times = {
      start: { dateTime: meeting.startAt.toISOString() },
      end: { dateTime: meeting.endAt.toISOString() },
    };
    let response = await this.request(token, target);
    if (response.status === 404) {
      response = await this.request(token, eventsUrl + query, "POST", {
        id: meeting.eventId,
        summary: "Corely appointment",
        visibility: "private",
        ...times,
        extendedProperties: { private: { corelyMeetingId: meeting.eventId } },
        conferenceData: this.conference(meeting.eventId),
      });
      if (response.status === 409) {
        response = await this.request(token, target);
      }
    }
    let data = await this.readEvent(response, meeting.eventId);
    const needsConference =
      data.conferenceData?.createRequest?.status?.statusCode === "failure" ||
      (!data.hangoutLink &&
        !data.conferenceData?.createRequest &&
        !data.conferenceData?.entryPoints?.length);
    if (
      needsConference ||
      Date.parse(data.start?.dateTime ?? "") !== meeting.startAt.getTime() ||
      Date.parse(data.end?.dateTime ?? "") !== meeting.endAt.getTime()
    ) {
      data = await this.readEvent(
        await this.request(token, target + query, "PATCH", {
          ...times,
          ...(needsConference ? { conferenceData: this.conference(randomUUID()) } : {}),
        }),
        meeting.eventId
      );
    }
    const join = MeetingLinkSchema.safeParse(
      data.hangoutLink ??
        data.conferenceData?.entryPoints?.find(({ entryPointType }) => entryPointType === "video")
          ?.uri
    );
    return join.success && new URL(join.data).hostname === "meet.google.com" ? join.data : null;
  }

  async cancel(
    scope: GoogleCalendarAccountScope,
    meeting: Pick<CalendarMeeting, "eventId" | "accountId">
  ) {
    const token = await this.connection.accessToken(scope, meeting.accountId);
    const target = `${eventsUrl}/${encodeURIComponent(meeting.eventId)}`;
    const event = await this.request(token, target);
    if (event.status === 404 || event.status === 410) {
      return;
    }
    if ((await this.readEvent(event, meeting.eventId, true)).status === "cancelled") {
      return;
    }
    const response = await this.request(token, target + "?sendUpdates=none", "DELETE");
    if (!response.ok && response.status !== 404 && response.status !== 410) {
      throw new ServiceUnavailableException("Google Calendar could not cancel the event.");
    }
  }

  private conference(requestId: string) {
    return { createRequest: { requestId, conferenceSolutionKey: { type: "hangoutsMeet" } } };
  }

  private request(token: string, url: string, method = "GET", body?: object) {
    return fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(6000),
    });
  }

  private async readEvent(response: Response, eventId: string, allowCancelled = false) {
    if (!response.ok) {
      throw new ServiceUnavailableException(
        "Google Calendar could not prepare the meeting. Try again or paste a link."
      );
    }
    const event = eventSchema.parse(await response.json());
    if (event.status === "cancelled") {
      if (allowCancelled) {
        return event;
      }
      throw new ServiceUnavailableException(
        "The Google event was cancelled. Paste a meeting link instead."
      );
    }
    if (event.extendedProperties?.private.corelyMeetingId !== eventId) {
      throw new ServiceUnavailableException("Google Calendar returned a different event.");
    }
    return event;
  }
}
