import { expect, it } from "vitest";
import { localInstant, localValue } from "./local-time";

it("reads a local time back as it was entered", () => {
  const instant = localInstant("2027-01-20T10:00");
  expect(instant).toBe(new Date(2027, 0, 20, 10).toISOString());
  expect(localValue(instant)).toBe("2027-01-20T10:00");
  expect(localValue(null)).toBe("");
});

it("rejects times that do not exist", () => {
  expect(localInstant("2027-02-30T10:00")).toBeNull();
  expect(localInstant("120277-01-01T10:00")).toBeNull();
});
