import { expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { OutboxEvent } from "../../outbox/event-handler.interface";
import { CoachingExportBundleRequestedHandler } from "./coaching-export-bundle-requested.handler";

type Deps = ConstructorParameters<typeof CoachingExportBundleRequestedHandler>;
type Sessions = Awaited<ReturnType<Deps[0]["listEngagementSessions"]>>;
type Checkout = Awaited<ReturnType<Deps[3]["getByEngagement"]>>;
type Appointments = Awaited<ReturnType<Deps[4]["listAppointments"]>>;

it("exports the current time of moved appointments and marks cancelled ones", async () => {
  const repo = mock<Deps[0]>();
  const artifacts = mock<Deps[2]>();
  const checkouts = mock<Deps[3]>();
  const holds = mock<Deps[4]>();
  const at = (day: number, hour = 9) => new Date(Date.UTC(2027, 2, day, hour));
  const interval = (day: number) => ({ startAt: at(day), endAt: at(day, 10) });
  repo.findEngagementById.mockResolvedValue({
    id: "engagement",
  } as Awaited<ReturnType<Deps[0]["findEngagementById"]>>);
  repo.listEngagementSessions.mockResolvedValue([
    { id: "held", status: "completed", sequenceNo: 1, bookingHoldId: null, ...interval(1) },
    { id: "moved", status: "scheduled", sequenceNo: 2, bookingHoldId: "two", ...interval(8) },
    { id: "gone", status: "scheduled", sequenceNo: 3, bookingHoldId: "three", ...interval(15) },
  ] as Sessions);
  repo.listTimeline.mockResolvedValue([]);
  checkouts.getByEngagement.mockResolvedValue({ bookingHoldId: "one" } as Checkout);
  holds.listAppointments.mockResolvedValue([
    { id: "two", ...interval(8), booking: { status: "CONFIRMED", ...interval(10) } },
    { id: "three", ...interval(15), booking: { status: "CANCELLED", ...interval(15) } },
  ] as Appointments);
  artifacts.createPdfArtifact.mockResolvedValue({ documentId: "document", fileId: "file" });

  await new CoachingExportBundleRequestedHandler(
    repo,
    { listLinkedDocuments: { execute: async () => ({}) } } as unknown as Deps[1],
    artifacts,
    checkouts,
    holds
  ).handle({
    tenantId: "tenant",
    payload: { workspaceId: "workspace", engagementId: "engagement" },
  } as OutboxEvent);

  const text = Buffer.from(artifacts.createPdfArtifact.mock.calls[0][0].bytes).toString("latin1");
  expect(text).toContain("held completed 2027-03-01T09:00:00.000Z");
  expect(text).toContain("moved scheduled 2027-03-10T09:00:00.000Z");
  expect(text).toContain("gone no appointment");
});
