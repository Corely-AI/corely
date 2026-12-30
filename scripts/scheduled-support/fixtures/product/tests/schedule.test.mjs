import assert from "node:assert/strict";
import { test } from "node:test";
import { upcomingBookingsPath } from "../src/schedule.mjs";

test("upcoming bookings open under Schedule", () => {
  assert.equal(upcomingBookingsPath(), "/schedule/upcoming");
});
