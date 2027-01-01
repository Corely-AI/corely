import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "@corely/api-client";
import { describeSessionExpiry, readSessionExpiry } from "./session-expiry";

const expiresAt = "2027-01-02T08:15:00.000Z";

test("reads the expiry and accepts fields added by newer servers", async () => {
  assert.equal(await readSessionExpiry(async () => ({ expiresAt, later: true })), expiresAt);
});

test("hides the expiry when the lookup fails, except for a rejected session", async () => {
  const fail = (status: number) => async () => {
    throw new HttpError("Request failed", status);
  };
  assert.equal(await readSessionExpiry(fail(404)), null);
  assert.equal(await readSessionExpiry(fail(502)), null);
  assert.equal(await readSessionExpiry(() => Promise.reject(new Error("timed out"))), null);
  assert.equal(await readSessionExpiry(async () => ({})), null);
  await assert.rejects(readSessionExpiry(fail(401)), { status: 401 });
});

test("shows local time and the time left", () => {
  for (const [now, left] of [
    ["2027-01-01T20:15:00.000Z", "12h 0m"],
    ["2027-01-02T07:30:30.000Z", "44m"],
    ["2027-01-02T09:00:00.000Z", "0m"],
  ]) {
    assert.equal(
      describeSessionExpiry(expiresAt, new Date(now), "Europe/Berlin"),
      `2 Jan 2027, 09:15 (in ${left})`
    );
  }
});
