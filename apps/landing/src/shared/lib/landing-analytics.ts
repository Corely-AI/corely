import type { PostHog } from "posthog-js/dist/module.no-external.js";
import { corelyLocales } from "@corely/contracts/localization";
import { signupSources } from "@corely/web-shared/lib/signup-funnel.ts";
import {
  analyticsAvailable,
  analyticsConfig,
  getAnalyticsChoice,
  onAnalyticsChoice,
  startAnalyticsSession,
} from "./analytics-consent";

const landingEvents = [
  "homepage_view",
  "signup_cta_click",
  "office_promo_view",
  "office_promo_click",
  "office_detail_view",
  "office_contact_start",
  "office_email_click",
  "office_whatsapp_click",
] as const;
// office_inquiry_accepted is reserved for a future confirmed server submission.
type LandingEventName = (typeof landingEvents)[number];
const eventNames = new Set<string>(landingEvents);
const placements = new Set<string>([
  ...signupSources,
  "nav",
  "page",
  "contact",
  "contact-address",
  "contact-whatsapp",
  "contact-number",
  "offer-monthly",
  "offer-setup",
]);
const offers = new Set(["monthly", "setup", "unsure"]);
const locales = new Set<string>(corelyLocales);

export function isLandingEvent(name: string) {
  return eventNames.has(name);
}

export function landingProperties(details: Record<string, unknown>) {
  const values: Record<string, string> = {};
  for (const [key, allowed] of [
    ["locale", locales],
    ["placement", placements],
    ["offer", offers],
  ] as const) {
    const value = details[key];
    if (typeof value === "string" && allowed.has(value)) {
      values[key] = value;
    }
  }
  return values;
}

let client: PostHog | undefined;
let activeSession: string | undefined;
let activation = 0;
const readyListeners = new Set<() => void>();

function updateAnalytics() {
  const attempt = ++activation;
  activeSession = undefined;
  if (!analyticsConfig || !analyticsAvailable() || getAnalyticsChoice() !== "accepted") {
    client?.reset(true);
    return;
  }

  const config = analyticsConfig;
  void import("./posthog-client")
    .then(({ initializePostHog }) => {
      // The visitor may withdraw while this chunk is in flight.
      if (attempt !== activation || getAnalyticsChoice() !== "accepted") {
        return;
      }
      activeSession = startAnalyticsSession();
      if (!activeSession) {
        return;
      }
      client ??= initializePostHog(config, () =>
        getAnalyticsChoice() === "accepted" ? activeSession : undefined
      );
      for (const listener of readyListeners) {
        listener();
      }
    })
    .catch(() => {
      if (attempt === activation) {
        activeSession = undefined;
      }
    });
}

export function trackLandingEvent(
  name: LandingEventName,
  details: { locale?: string; placement?: string; offer?: string }
) {
  if (!client || !activeSession || getAnalyticsChoice() !== "accepted" || !isLandingEvent(name)) {
    return false;
  }
  // Actions before consent or SDK readiness are discarded. Nothing is replayed.
  return Boolean(client.capture(name, landingProperties(details)));
}

/** The consented visit to hand to the app, or undefined when nothing is being measured. */
export function currentVisit() {
  return client && getAnalyticsChoice() === "accepted" ? activeSession : undefined;
}

let watchingConsent = false;

function heroIsVisible(target: HTMLElement) {
  const { top, right, bottom, left, width, height } = target.getBoundingClientRect();
  const visibleWidth = Math.max(0, Math.min(right, window.innerWidth) - Math.max(0, left));
  const visibleHeight = Math.max(0, Math.min(bottom, window.innerHeight) - Math.max(0, top));
  return width * height > 0 && (visibleWidth * visibleHeight) / (width * height) >= 0.6;
}

export function observeView(
  target: HTMLElement,
  name: "homepage_view" | "office_promo_view" | "office_detail_view",
  getDetails: () => { locale: string; placement?: "hero" | "page" },
  visibilityBoundary?: HTMLElement
) {
  if (!analyticsAvailable()) {
    return;
  }

  let recorded = false;
  let intersects = name !== "office_promo_view";
  function reportView() {
    if (
      !recorded &&
      document.visibilityState === "visible" &&
      intersects &&
      target.isConnected &&
      visibilityBoundary?.getAttribute("aria-hidden") !== "true" &&
      (name !== "office_promo_view" || heroIsVisible(target))
    ) {
      recorded = trackLandingEvent(name, getDetails());
      if (recorded) {
        observer?.disconnect();
        visibilityObserver?.disconnect();
        document.removeEventListener("visibilitychange", reportView);
        readyListeners.delete(reportView);
      }
    }
  }

  // The hero must be in the viewport when the SDK becomes ready.
  const observer =
    name === "office_promo_view" && "IntersectionObserver" in window
      ? new IntersectionObserver(
          ([entry]) => {
            intersects = entry.isIntersecting && entry.intersectionRatio >= 0.6;
            reportView();
          },
          { threshold: 0.6 }
        )
      : undefined;
  // Carousel slides share the same geometry even while inactive.
  const visibilityObserver =
    visibilityBoundary && "MutationObserver" in window
      ? new MutationObserver(reportView)
      : undefined;
  if (visibilityBoundary) {
    visibilityObserver?.observe(visibilityBoundary, {
      attributes: true,
      attributeFilter: ["aria-hidden"],
    });
  }
  observer?.observe(target);
  document.addEventListener("visibilitychange", reportView);
  readyListeners.add(reportView);
  if (!watchingConsent) {
    watchingConsent = true;
    onAnalyticsChoice(updateAnalytics);
    updateAnalytics();
  } else {
    reportView();
  }
}
