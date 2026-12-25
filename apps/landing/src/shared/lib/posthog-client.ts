import type { BeforeSendFn, PostHogConfig } from "posthog-js";
import posthog from "posthog-js/dist/module.no-external.js";
import { isLandingEvent, landingProperties } from "./landing-analytics";

export function initializePostHog(
  { token, host }: { token: string; host: string },
  approvedSession: () => string | undefined
) {
  const beforeSend: BeforeSendFn = (event) => {
    const session = approvedSession();
    if (!session || !event || !isLandingEvent(event.event)) {
      return null;
    }
    // Rebuild the payload instead of filtering known SDK fields. A future SDK field
    // must not expose the visitor's URL, referrer, link destination, or form input.
    return {
      event: event.event,
      uuid: event.uuid,
      timestamp: event.timestamp,
      properties: {
        ...landingProperties(event.properties),
        token,
        distinct_id: session,
        $process_person_profile: false,
        $geoip_disable: true,
      },
    };
  };

  posthog.init(token, {
    api_host: host,
    ui_host: "https://eu.posthog.com",
    // The pinned SDK implements this transport but omits it from PostHogConfig.
    // Beacon requests bypass its retry queue. Verify the actual transport in the browser suite.
    api_transport: "sendBeacon" as PostHogConfig["api_transport"],
    request_batching: false,
    disable_compression: true,
    persistence: "memory",
    disable_persistence: true,
    cross_subdomain_cookie: false,
    person_profiles: "never",
    ip: false,
    debug: false,
    save_referrer: false,
    save_campaign_params: false,
    capture_pageview: false,
    capture_pageleave: false,
    autocapture: false,
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    advanced_disable_feature_flags: true,
    before_send: beforeSend,
  });
  return posthog;
}
