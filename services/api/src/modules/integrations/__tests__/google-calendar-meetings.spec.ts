import { afterEach, describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { GoogleCalendarMeetings } from "../infrastructure/providers/google-calendar-meetings";
import { GoogleCalendarConnection } from "../infrastructure/oauth/google-calendar-connection";
import { IntegrationSecretsService } from "../infrastructure/secrets/integration-secrets.service";

afterEach(() => vi.unstubAllGlobals());

describe("Google Calendar meeting provisioning", () => {
  it("binds consent to the same workspace, host and browser tab and preserves connected accounts", async () => {
    type Deps = ConstructorParameters<typeof GoogleCalendarConnection>;
    const env = mock<Deps[0]>({
      API_BASE_URL: "https://api.example.test",
      WEB_BASE_URL: "https://app.example.test",
      GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar-client",
      GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-test-secret",
      GOOGLE_CALENDAR_OAUTH_REDIRECT_URI: undefined,
      INTEGRATIONS_SECRET_KEY: "integration-unit-test-key",
    });
    const store = mock<Deps[2]>();
    type Entry = NonNullable<Awaited<ReturnType<Deps[2]["get"]>>>;
    const stored = new Map<string, Entry>();
    const storageKey = ({ scope, key }: Pick<Entry, "scope" | "key">) =>
      JSON.stringify([scope, key]);
    store.get.mockImplementation(async (key) => stored.get(storageKey(key)) ?? null);
    store.set.mockImplementation(async (value) => {
      const entry = mock<Entry>(value);
      stored.set(storageKey(value), entry);
      return entry;
    });
    const tx = mock<Parameters<Parameters<Deps[4]["withinTransaction"]>[0]>[0]>();
    const uow = mock<Deps[4]>();
    uow.withinTransaction.mockImplementation((run) => run(tx));
    const audit = mock<Deps[5]>();
    const service = new GoogleCalendarConnection(
      env,
      new IntegrationSecretsService(env),
      store,
      { now: () => new Date("2030-01-02T09:00:00Z") },
      uow,
      audit
    );
    const scope = { tenantId: "tenant", workspaceId: "workspace", userId: "host" };
    const original = {
      ...scope,
      moduleId: "integrations",
      scope: "workspace:workspace:google-calendar",
      key: scope.userId,
    };
    const secrets = new IntegrationSecretsService(env);
    await store.set({
      ...original,
      value: secrets.encrypt(
        JSON.stringify({
          sub: "previous-account",
          email: "previous@example.test",
          refreshToken: "previous-fixture-refresh",
        })
      ),
    });
    const path = "/booking/bookings/booking";
    const { url, browserProof } = service.start(scope, path);
    const authorize = new URL(url);
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    const { destination, ticket } = service.callback(
      authorize.searchParams.get("state") ?? undefined,
      "provider-code"
    );
    expect(destination.toString()).toBe(`https://app.example.test${path}`);
    expect(ticket).toBeTruthy();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({
          access_token: "test-access",
          refresh_token: "test-refresh",
          scope: "https://www.googleapis.com/auth/calendar.events.owned",
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          sub: "provider-account",
          email: "coach@example.test",
          email_verified: true,
        })
      );
    vi.stubGlobal("fetch", fetch);
    await expect(
      service.complete({ ...scope, workspaceId: "other" }, path, ticket!, browserProof)
    ).rejects.toMatchObject({ status: 403 });
    await expect(service.complete(scope, path, ticket!, "different-tab")).rejects.toMatchObject({
      status: 403,
    });
    expect(fetch).not.toHaveBeenCalled();
    await service.complete(scope, path, ticket!, browserProof);
    await expect(service.account(scope)).resolves.toMatchObject({ sub: "provider-account" });
    await expect(service.account(scope, "previous-account")).resolves.toMatchObject({
      sub: "previous-account",
    });
    fetch.mockResolvedValueOnce(Response.json({ access_token: "older-access" }));
    await expect(service.accessToken(scope, "previous-account")).resolves.toBe("older-access");
    const oldGrant = fetch.mock.lastCall?.[1]?.body;
    expect(oldGrant).toBeInstanceOf(URLSearchParams);
    expect((oldGrant as URLSearchParams).get("refresh_token")).toBe("previous-fixture-refresh");
    expect(store.set).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "tenant",
        key: "host",
        scope: "workspace:workspace:google-calendar",
      }),
      tx
    );
    expect(JSON.stringify([...store.set.mock.calls, ...audit.log.mock.calls])).not.toContain(
      "test-refresh"
    );
  });

  it("creates a private event once and reads the eventually available Meet link", async () => {
    const connection = mock<ConstructorParameters<typeof GoogleCalendarMeetings>[0]>();
    connection.accessToken.mockResolvedValue("test-access-token");
    const calendar = new GoogleCalendarMeetings(connection);
    const scope = { tenantId: "tenant", workspaceId: "workspace", userId: "coach" };
    const meeting = {
      accountId: "google-account",
      eventId: "0123456789abcdef",
      startAt: new Date("2030-01-02T09:00:00Z"),
      endAt: new Date("2030-01-02T09:30:00Z"),
    };
    const event = {
      start: { dateTime: meeting.startAt.toISOString() },
      end: { dateTime: meeting.endAt.toISOString() },
      extendedProperties: { private: { corelyMeetingId: meeting.eventId } },
    };
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        Response.json({
          ...event,
          conferenceData: { createRequest: { status: { statusCode: "pending" } } },
        })
      )
      .mockResolvedValueOnce(
        Response.json({ ...event, hangoutLink: "https://meet.google.com/abc-defg-hij" })
      );
    vi.stubGlobal("fetch", fetch);
    await expect(calendar.ensure(scope, meeting)).resolves.toBeNull();
    await expect(calendar.ensure(scope, meeting)).resolves.toBe(
      "https://meet.google.com/abc-defg-hij"
    );
    const creates = fetch.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(creates).toHaveLength(1);
    expect(creates[0]?.[0]).toContain("conferenceDataVersion=1&sendUpdates=none");
    const payload: unknown = JSON.parse(String(creates[0]?.[1]?.body));
    expect(payload).toMatchObject({
      id: meeting.eventId,
      visibility: "private",
      conferenceData: {
        createRequest: {
          requestId: meeting.eventId,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
    });
    expect(payload).not.toHaveProperty("attendees");
  });

  it("requests a conference again when the calendar event has no conferencing", async () => {
    const connection = mock<ConstructorParameters<typeof GoogleCalendarMeetings>[0]>();
    connection.accessToken.mockResolvedValue("test-access-token");
    const calendar = new GoogleCalendarMeetings(connection);
    const scope = { tenantId: "tenant", workspaceId: "workspace", userId: "coach" };
    const meeting = {
      accountId: "google-account",
      eventId: "0123456789abcdef",
      startAt: new Date("2030-01-02T09:00:00Z"),
      endAt: new Date("2030-01-02T09:30:00Z"),
    };
    const event = {
      start: { dateTime: meeting.startAt.toISOString() },
      end: { dateTime: meeting.endAt.toISOString() },
      extendedProperties: { private: { corelyMeetingId: meeting.eventId } },
    };
    const joinUrl = "https://meet.google.com/abc-defg-hij";
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(event))
      .mockResolvedValueOnce(Response.json({ ...event, hangoutLink: joinUrl }));
    vi.stubGlobal("fetch", fetch);
    await expect(calendar.ensure(scope, meeting)).resolves.toBe(joinUrl);
    const update = fetch.mock.calls[1]?.[1];
    expect(update?.method).toBe("PATCH");
    expect(JSON.parse(String(update?.body))).toMatchObject({
      conferenceData: { createRequest: { conferenceSolutionKey: { type: "hangoutsMeet" } } },
    });
  });
});
