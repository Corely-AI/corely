import type { BeforeSendFn, PostHog, PostHogConfig } from "posthog-js";
import { corelyLocales } from "@corely/contracts/localization";

/**
 * Corely Office measurement events. Only allowlisted locale, placement and offer
 * values are sent: never form values, contact details, free text or query strings.
 */
export type OfficeEventName =
  | "office_promo_view"
  | "office_promo_click"
  | "office_detail_view"
  | "office_contact_start"
  | "office_inquiry_accepted"
  | "office_email_click"
  | "office_whatsapp_click";

const officeEvents = new Set<string>([
  "office_promo_view",
  "office_promo_click",
  "office_detail_view",
  "office_contact_start",
  "office_inquiry_accepted",
  "office_email_click",
  "office_whatsapp_click",
]);
const placements = new Set([
  "hero",
  "footer",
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

let client: Promise<PostHog> | undefined;

function withoutQuery(value: unknown) {
  if (typeof value !== "string") {
    return value;
  }
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

/** Keeps query strings and fragments out of Office events. Other events are unchanged. */
const stripOfficeUrls: BeforeSendFn = (event) => {
  if (!event || !officeEvents.has(event.event)) {
    return event;
  }
  const properties = { ...event.properties };
  for (const key of [
    "$current_url",
    "$referrer",
    "$initial_referrer",
    "$session_entry_url",
    "$session_entry_referrer",
  ]) {
    if (key in properties) {
      properties[key] = withoutQuery(properties[key]);
    }
  }
  return { ...event, properties };
};

/** Starts PostHog once when a project key is configured. Pages work without it. */
export function startLandingAnalytics(options: Partial<PostHogConfig> = {}) {
  if (!import.meta.env.VITE_POSTHOG_KEY || client) {
    return;
  }
  client = Promise.all([import("./posthog-client"), import("posthog-js")]).then(
    ([{ initializePostHog }, { default: posthog }]) => {
      initializePostHog({ ...options, before_send: stripOfficeUrls });
      return posthog;
    }
  );
}

export function trackOfficeEvent(
  name: OfficeEventName,
  details: { locale?: string; placement?: string; offer?: string }
) {
  if (!client) {
    return;
  }
  const properties: Record<string, string> = {};
  if (details.locale && locales.has(details.locale)) {
    properties.locale = details.locale;
  }
  if (details.placement && placements.has(details.placement)) {
    properties.placement = details.placement;
  }
  if (details.offer && offers.has(details.offer)) {
    properties.offer = details.offer;
  }
  void client
    .then((posthog) => {
      if (posthog.__loaded) {
        // Beacon delivery survives the navigation that usually follows these clicks.
        posthog.capture(name, properties, { transport: "sendBeacon" });
      }
    })
    .catch(() => undefined);
}
