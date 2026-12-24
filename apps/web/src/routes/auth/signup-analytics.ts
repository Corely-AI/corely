import { corelyLocales } from "@corely/contracts/localization";
import {
  readPostHogConfig,
  readVisitFragment,
  signupSources,
  visitFragmentPrefix,
  type SignupSource,
} from "@corely/web-shared/lib/signup-funnel";

type SignupEvent =
  | "signup_form_view"
  | "signup_form_start"
  | "signup_submit"
  | "signup_error"
  | "signup_completed";
export type SignupErrorReason = "validation" | "email_taken" | "network" | "other";

// Kept in memory only. Reloading or closing the page ends measurement.
let visit: { id: string; src?: SignupSource } | undefined;

const landingSite = "https://corely.one/";

/**
 * Take the consented visit handed over by the landing site and clear it from the address bar.
 * Only that site adds a visit, and only after consent. A shared or made-up link does not count.
 */
export function receiveSignupVisit() {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(visitFragmentPrefix)) {
    return;
  }
  window.history.replaceState(window.history.state, "", pathname + search);
  const id = document.referrer.startsWith(landingSite) ? readVisitFragment(hash) : undefined;
  const src = new URLSearchParams(search).get("src");
  visit = id ? { id, src: signupSources.find((source) => source === src) } : undefined;
}

/** Without a consented visit nothing is sent. Never pass form values or error text. */
export function trackSignup(event: SignupEvent, reason?: SignupErrorReason) {
  const config = visit && readPostHogConfig();
  if (!visit || !config) {
    return;
  }
  try {
    void fetch(`${config.host}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      body: JSON.stringify({
        api_key: config.token,
        event,
        distinct_id: visit.id,
        timestamp: new Date().toISOString(),
        properties: {
          locale: corelyLocales.find((locale) => locale === document.documentElement.lang),
          src: visit.src,
          reason,
          $process_person_profile: false,
          $geoip_disable: true,
        },
      }),
    }).catch(() => undefined);
  } catch {
    // Analytics must never affect rendering, submission, or navigation.
  }
}
