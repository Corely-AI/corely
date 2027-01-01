import { NotFoundException } from "@nestjs/common";
import { PromptRegistry, StaticPromptProvider, promptDefinitions } from "@corely/prompts";
import { beforeEach, describe, expect, it } from "vitest";
import { mock, mockReset } from "vitest-mock-extended";
import type { CoachingSessionRecord } from "../domain/coaching.types";
import { ClientCoachingAssistant, limitHistory } from "./client-coaching-assistant";

type Deps = ConstructorParameters<typeof ClientCoachingAssistant>;
type Access = Awaited<ReturnType<Deps[0]["authorize"]>>;

const scope = { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" };
const now = new Date("2027-03-01T09:00:00.000Z");
const documents = mock<Deps[0]>();
const services = mock<Deps[1]>();
const entitlements = mock<Deps[2]>();
const repo = mock<Deps[3]>();
const holds = mock<Deps[4]>();
const counters = mock<Deps[7]>();
const storage = mock<Deps[8]>();
const model = mock<Deps[9]>();
const audit = mock<Deps[10]>();
const timezones = mock<Deps[12]>();

const assistant = new ClientCoachingAssistant(
  documents,
  services,
  entitlements,
  repo,
  holds,
  new PromptRegistry([new StaticPromptProvider(promptDefinitions)]),
  { APP_ENV: "test" } as unknown as Deps[6],
  counters,
  storage,
  model,
  audit,
  { now: () => now },
  timezones
);
const ask = (question = "What did I want to practise?") => assistant.ask(scope, "token", question);

beforeEach(() => {
  [
    documents,
    services,
    entitlements,
    repo,
    holds,
    counters,
    storage,
    model,
    audit,
    timezones,
  ].forEach((dependency) => mockReset(dependency));
  documents.authorize.mockResolvedValue({
    checkout: { serviceOfferingId: "service", bookingHoldId: "hold", clientPartyId: "client" },
    engagement: { archivedAt: null },
    partyId: "client",
  } as Access);
  services.offersClientAssistant.mockResolvedValue(true);
  entitlements.isAppEnabled.mockResolvedValue(true);
  counters.claimFixedWindow.mockResolvedValue(true);
  repo.listEngagementSessions.mockResolvedValue([
    { id: "session", sequenceNo: 1, status: "completed", startAt: now, endAt: now },
  ] as CoachingSessionRecord[]);
  holds.listAppointments.mockResolvedValue([]);
  storage.get.mockImplementation(async ({ key }) =>
    key === "preparation-answers"
      ? ({ value: [{ question: "Ziel", answer: "Sprechen üben – Đà Nẵng" }] } as never)
      : null
  );
  model.generateText.mockResolvedValue('{"answer":"You wanted to practise speaking.","ids":[2]}');
});

describe("client coaching assistant", () => {
  it("answers from the client's own records and names the source", async () => {
    await expect(ask()).resolves.toEqual({
      status: "answered",
      answer: "You wanted to practise speaking.",
      sources: [{ kind: "preparation", sequenceNo: 1, sessionAt: now.toISOString() }],
      checkedAt: now.toISOString(),
      omittedRecords: 0,
    });
    const { userPrompt } = model.generateText.mock.calls[0][0];
    expect(userPrompt).toContain("Ziel: Sprechen üben – Đà Nẵng");
    expect(storage.get.mock.calls.map(([{ key }]) => key)).toEqual([
      "preparation-answers",
      "debrief-answers",
    ]);
    expect(JSON.stringify(audit.log.mock.calls)).not.toContain("practise");
  });

  it.each([
    ["no source", '{"answer":"Practise speaking.","ids":[]}'],
    ["an abstention", '{"answer":"","ids":[]}'],
  ])("does not show an answer for %s", async (_case, output) => {
    model.generateText.mockResolvedValue(output);
    await expect(ask()).resolves.toEqual({ status: "insufficient" });
  });

  it.each([
    ["an empty reply", ""],
    ["a reply that was cut off", '{"answer":"You wanted to pra'],
    ["an unknown source", '{"answer":"Practise speaking.","ids":[9]}'],
  ])("does not blame the client's records for %s", async (_case, output) => {
    model.generateText.mockResolvedValue(output);
    await expect(ask()).resolves.toEqual({ status: "unavailable" });
  });

  it("gives the model session times in the workspace's time zone", async () => {
    const late = new Date("2027-03-01T23:30:00.000Z");
    repo.listEngagementSessions.mockResolvedValue([
      { id: "session", sequenceNo: 1, status: "completed", startAt: late, endAt: late },
    ] as CoachingSessionRecord[]);
    timezones.forWorkspace.mockResolvedValue("Europe/Berlin");
    await ask();
    expect(model.generateText.mock.calls[0][0].userPrompt).toContain(
      "2027-03-02 00:30 Europe/Berlin"
    );
  });

  it("does not call the model when the coach, the workspace or the limit forbids it", async () => {
    services.offersClientAssistant.mockResolvedValueOnce(false);
    await expect(ask()).resolves.toEqual({ status: "unavailable" });
    entitlements.isAppEnabled.mockResolvedValueOnce(false);
    await expect(ask()).resolves.toEqual({ status: "unavailable" });
    counters.claimFixedWindow.mockResolvedValueOnce(false);
    await expect(ask()).resolves.toEqual({ status: "unavailable" });
    documents.authorize.mockRejectedValueOnce(new NotFoundException());
    await expect(ask()).rejects.toThrow(NotFoundException);
    expect(model.generateText).not.toHaveBeenCalled();
  });

  it("withholds the answer when access ends while the model responds", async () => {
    services.offersClientAssistant.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(ask()).resolves.toEqual({ status: "unavailable" });
    model.generateText.mockRejectedValueOnce(new Error("Provider is down"));
    await expect(ask()).resolves.toEqual({ status: "unavailable" });
  });

  it("keeps the newest records within the limit", () => {
    const record = (sequenceNo: number, length: number) => ({
      kind: "session" as const,
      sequenceNo,
      sessionAt: now.toISOString(),
      text: "x".repeat(length),
    });
    const { kept, omitted } = limitHistory([record(1, 2), record(2, 9), record(3, 5)], 10);
    expect(kept.map(({ sequenceNo }) => sequenceNo)).toEqual([3]);
    expect(omitted).toBe(2);

    const long = limitHistory([record(1, 2), record(2, 30)], 10);
    expect(long.kept.map(({ text }) => text.length)).toEqual([10]);
    expect(long.omitted).toBe(2);
  });
});
