import { describe, expect, it } from "vitest";
import { SupportTicketStatusSchema } from "@corely/contracts";
import {
  SUPPORT_STATUS_TRANSITIONS,
  canRequesterReopen,
  canTransitionSupportStatus,
  medianResponseMinutes,
  responseDueAt,
  responseTargetOf,
  supportTicketReference,
} from "../domain/support-ticket.rules";

const at = (iso: string) => new Date(iso);
const started = at("2026-12-01T09:00:00.000Z");

describe("support ticket lifecycle", () => {
  it("defines transitions for every helpdesk status and never targets itself", () => {
    for (const status of SupportTicketStatusSchema.options) {
      expect(SUPPORT_STATUS_TRANSITIONS[status]).toBeDefined();
      expect(canTransitionSupportStatus(status, status)).toBe(false);
    }
  });

  it("only reopens from resolved or closed and never skips resolution on close", () => {
    expect(canTransitionSupportStatus("NEW", "RESOLVED")).toBe(true);
    expect(canTransitionSupportStatus("NEW", "CLOSED")).toBe(false);
    expect(canTransitionSupportStatus("IN_PROGRESS", "REOPENED")).toBe(false);
    expect(canTransitionSupportStatus("RESOLVED", "REOPENED")).toBe(true);
    expect(canTransitionSupportStatus("CLOSED", "REOPENED")).toBe(true);
    expect(canTransitionSupportStatus("CLOSED", "IN_PROGRESS")).toBe(false);
    expect(canRequesterReopen("RESOLVED")).toBe(true);
    expect(canRequesterReopen("WAITING")).toBe(false);
  });

  it("derives a short stable reference", () => {
    expect(supportTicketReference("ab12cd34ef56")).toBe("HD-AB12CD34");
  });
});

describe("response target clock", () => {
  const due = responseDueAt(started, 24);

  it("adds elapsed hours on UTC instants, across a daylight-saving change", () => {
    expect(due.toISOString()).toBe("2026-12-02T09:00:00.000Z");
    // 29 March 2026 has 23 local hours in Europe/Berlin; the target stays 24 elapsed hours.
    expect(responseDueAt(at("2026-03-28T12:00:00.000Z"), 24).toISOString()).toBe(
      "2026-03-29T12:00:00.000Z"
    );
  });

  it("reports pending, overdue, met and missed", () => {
    const clock = { clockStartedAt: started, responseDueAt: due, respondedAt: null };
    expect(responseTargetOf(clock, at("2026-12-02T09:00:00.000Z"))?.state).toBe("PENDING");
    expect(responseTargetOf(clock, at("2026-12-02T09:00:00.001Z"))?.state).toBe("OVERDUE");
    expect(responseTargetOf({ ...clock, respondedAt: due }, due)?.state).toBe("MET");
    expect(
      responseTargetOf({ ...clock, respondedAt: at("2026-12-02T10:00:00.000Z") }, due)?.state
    ).toBe("MISSED");
    expect(
      responseTargetOf({ clockStartedAt: null, responseDueAt: null, respondedAt: null }, due)
    ).toBeNull();
  });

  it("computes the median response time from answered tickets only", () => {
    const row = (minutes: number | null) => ({
      clockStartedAt: started,
      respondedAt: minutes === null ? null : new Date(started.getTime() + minutes * 60000),
    });
    expect(medianResponseMinutes([])).toBeNull();
    expect(medianResponseMinutes([row(null)])).toBeNull();
    expect(medianResponseMinutes([row(10), row(null), row(30), row(200)])).toBe(30);
    expect(medianResponseMinutes([row(10), row(31)])).toBe(21);
  });
});
