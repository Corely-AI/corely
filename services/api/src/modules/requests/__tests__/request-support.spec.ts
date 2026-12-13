import { describe, expect, it } from "vitest";
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { OperationalRequestRecord } from "../application/request-record";
import { canApplyRecord, failedApplication } from "../application/request-support";

const record = (
  kind: OperationalRequestRecord["kind"],
  overrides: Partial<OperationalRequestRecord> = {}
) =>
  ({
    kind,
    status: "APPROVED",
    application: { status: "FAILED" },
    ...overrides,
  }) as OperationalRequestRecord;

describe("request application hand-off (SHIFT-04)", () => {
  it("maps Shifts refusals to coarse reasons and keeps People failures unchanged", () => {
    const claim = record("SHIFT_CLAIM");
    expect(
      failedApplication(
        claim,
        new ConflictException({ code: "Shifts:ROSTER_CHANGED", message: "x" })
      )
    ).toEqual({ status: "FAILED", failure: "REJECTED_BY_SHIFTS", shiftsReason: "ROSTER_CHANGED" });
    expect(failedApplication(claim, new ForbiddenException())).toEqual({
      status: "FAILED",
      failure: "REJECTED_BY_SHIFTS",
      shiftsReason: "NOT_PERMITTED",
    });
    expect(failedApplication(claim, new NotFoundException())).toEqual({
      status: "FAILED",
      failure: "REJECTED_BY_SHIFTS",
    });
    expect(failedApplication(claim, new ServiceUnavailableException())).toEqual({
      status: "FAILED",
      failure: "TEMPORARILY_UNAVAILABLE",
    });
    expect(failedApplication(claim, new Error("database"))).toEqual({
      status: "FAILED",
      failure: "TEMPORARILY_UNAVAILABLE",
    });
    expect(failedApplication(record("ABSENCE"), new ConflictException())).toEqual({
      status: "FAILED",
      failure: "REJECTED_BY_PEOPLE",
    });
  });

  it("allows applying approved absences and shift requests that are pending or failed", () => {
    expect(canApplyRecord(record("SHIFT_SWAP"))).toBe(true);
    expect(canApplyRecord(record("ABSENCE", { application: { status: "PENDING" } }))).toBe(true);
    expect(canApplyRecord(record("GENERAL"))).toBe(false);
    expect(
      canApplyRecord(record("SHIFT_CLAIM", { application: { status: "APPLIED", at: "x" } }))
    ).toBe(false);
    expect(canApplyRecord(record("SHIFT_CLAIM", { status: "REJECTED" }))).toBe(false);
  });
});
