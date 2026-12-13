import type { CaptureResult, PostHogConfig } from "posthog-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const init = vi.hoisted(() => vi.fn<(key: string, options: Partial<PostHogConfig>) => void>());
vi.mock("posthog-js/dist/module.no-external.js", () => ({ default: { init } }));

const config = {
  token: "phc_OnlySyntheticLandingTestingKey01",
  host: "https://eu.i.posthog.com",
};

function event(name: string, properties: CaptureResult["properties"] = {}): CaptureResult {
  return { uuid: "test-event", event: name, properties };
}

describe("landing analytics", () => {
  afterEach(() => {
    init.mockClear();
    vi.unstubAllEnvs();
  });

  it("rebuilds outbound Office events with only the allowed fields", async () => {
    const { initializePostHog } = await import("./posthog-client");
    initializePostHog(config, () => "synthetic-tab");
    const [[key, sdk]] = init.mock.calls;
    expect(key).toBe(config.token);
    expect(sdk).toMatchObject({
      api_host: config.host,
      api_transport: "sendBeacon",
      request_batching: false,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      autocapture: false,
      disable_session_recording: true,
      capture_pageview: false,
      capture_pageleave: false,
      disable_persistence: true,
      ip: false,
    });
    const guard = Array.isArray(sdk.before_send) ? sdk.before_send[0] : sdk.before_send;
    const captured = {
      ...event("office_promo_click", {
        locale: "vi",
        placement: "hero",
        offer: "injected-offer",
        distinct_id: "injected-user",
        $current_url: "https://example.test/?search=secret#contact",
        $referrer: "https://example.test/referrer?token=secret",
        $initial_referrer: "https://example.test/referrer",
        destination: "mailto:example@example.test",
        $set: { value: "private-name" },
      }),
      $set_once: { value: "private-input" },
    };
    expect(guard?.(captured)).toEqual({
      uuid: "test-event",
      event: "office_promo_click",
      timestamp: undefined,
      properties: {
        locale: "vi",
        placement: "hero",
        distinct_id: "synthetic-tab",
        token: config.token,
        $geoip_disable: true,
        $process_person_profile: false,
      },
    });
  });

  it("drops automatic and reserved events and stops immediately on withdrawal", async () => {
    const { initializePostHog } = await import("./posthog-client");
    let session: string | undefined = "synthetic-tab";
    initializePostHog(config, () => session);
    const guard = init.mock.calls[0][1].before_send;
    if (!guard || Array.isArray(guard)) {
      throw new Error("Missing PostHog before_send guard");
    }
    expect(guard(event("$pageview"))).toBeNull();
    expect(guard(event("office_inquiry_accepted"))).toBeNull();
    expect(guard(event("office_detail_view"))).not.toBeNull();
    session = undefined;
    expect(guard(event("office_detail_view"))).toBeNull();
  });

  it.each([
    { name: "unapproved", approved: "false", host: config.host, token: config.token },
    { name: "missing token", approved: "true", host: config.host, token: "" },
    { name: "non-project key", approved: "true", host: config.host, token: "phx_personal" },
    { name: "US host", approved: "true", host: "https://us.i.posthog.com", token: config.token },
    {
      name: "host with a path",
      approved: "true",
      host: config.host + "/alias",
      token: config.token,
    },
    { name: "missing host", approved: "true", host: "", token: config.token },
  ])("stays disabled with $name", async ({ approved, host, token }) => {
    vi.resetModules();
    vi.stubEnv("VITE_LANDING_POSTHOG_APPROVED", approved);
    vi.stubEnv("VITE_LANDING_POSTHOG_HOST", host);
    vi.stubEnv("VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN", token);
    expect((await import("./analytics-consent")).analyticsConfig).toBeUndefined();
  });

  it("recognizes explicitly approved EU configuration", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_LANDING_POSTHOG_APPROVED", "true");
    vi.stubEnv("VITE_LANDING_POSTHOG_HOST", config.host);
    vi.stubEnv("VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN", config.token);
    expect((await import("./analytics-consent")).analyticsConfig).toEqual(config);
  });
});
