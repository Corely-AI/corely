import { afterEach, expect, it, vi } from "vitest";
import { countSignup, invalidAttempt } from "@corely/web-shared/lib/signup-metrics";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function setup() {
  const send = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", send);
  vi.stubEnv("VITE_SIGNUP_METRICS_API_URL", "http://localhost:3000");
  vi.stubEnv("VITE_SIGNUP_METRICS_ENABLED", "true");
  return send;
}

it("drops events when disabled or when privacy signals are set", () => {
  const send = setup();
  vi.stubEnv("VITE_SIGNUP_METRICS_ENABLED", "false");
  countSignup("landing", "signup_click");
  vi.stubEnv("VITE_SIGNUP_METRICS_ENABLED", "true");
  vi.stubGlobal("navigator", { globalPrivacyControl: true });
  countSignup("web", "submitted");
  expect(send).not.toHaveBeenCalled();
});

it("does not submit to an arbitrary host or after Do Not Track", () => {
  const send = setup();
  vi.stubEnv("VITE_SIGNUP_METRICS_API_URL", "https://example.invalid");
  countSignup("web", "form_view");
  vi.stubEnv("VITE_SIGNUP_METRICS_API_URL", "https://api.corely.one");
  vi.stubGlobal("navigator", { doNotTrack: "1" });
  countSignup("web", "form_view");
  expect(send).not.toHaveBeenCalled();
});

it("reports one validation event per attempt, without credentials or page data", async () => {
  const send = setup();
  const invalid = invalidAttempt("web");
  invalid();
  invalid();
  expect(send).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  invalid();
  expect(send).toHaveBeenCalledTimes(1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  invalid();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0][1]).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
    redirect: "error",
    body: JSON.stringify({ surface: "web", stage: "validation_error" }),
  });
});

it("cannot break signup when measurement throws", () => {
  setup().mockImplementation(() => {
    throw Error("offline");
  });
  expect(() => countSignup("cash", "confirmed")).not.toThrow();
});
