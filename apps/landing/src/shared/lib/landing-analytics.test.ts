import type { BeforeSendFn, CaptureResult, PostHogConfig } from "posthog-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const initializePostHog = vi.hoisted(() => vi.fn<(options: Partial<PostHogConfig>) => void>());
vi.mock("./posthog-client", () => ({ initializePostHog }));
vi.mock("posthog-js", () => ({ default: { __loaded: true, capture: vi.fn() } }));

async function loadBeforeSend() {
  const { startLandingAnalytics } = await import("./landing-analytics");
  startLandingAnalytics();
  await vi.waitFor(() => expect(initializePostHog).toHaveBeenCalledOnce());
  return initializePostHog.mock.calls[0][0].before_send as BeforeSendFn;
}

function captured(event: string, properties: CaptureResult["properties"]): CaptureResult {
  return { uuid: "test-event", event, properties };
}

describe("Office event URL filtering", () => {
  beforeEach(() => {
    vi.resetModules();
    initializePostHog.mockClear();
    vi.stubEnv("VITE_POSTHOG_KEY", "test-key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    "$current_url",
    "$referrer",
    "$initial_referrer",
    "$session_entry_url",
    "$session_entry_referrer",
  ])("removes the query and fragment from %s", async (key) => {
    const beforeSend = await loadBeforeSend();
    const url = "https://corely.one/office";
    for (const value of [`${url}?email=user%40example.test#contact`, url]) {
      const result = beforeSend(captured("office_detail_view", { [key]: value }));
      expect(result?.properties[key]).toBe(url);
    }
  });

  it("leaves other events unchanged", async () => {
    const beforeSend = await loadBeforeSend();
    const event = captured("$pageview", { $session_entry_url: "https://corely.one/?utm_source=x" });
    expect(beforeSend(event)).toBe(event);
  });
});
