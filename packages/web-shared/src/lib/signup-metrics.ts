import type { SignupMetric } from "@corely/contracts";

// Only send coarse counters when this purpose has been enabled on the surface.
// Never pass a browser event, form value, user identifier, URL or error text.
export function countSignup(surface: SignupMetric["surface"], stage: SignupMetric["stage"]) {
  try {
    if (
      import.meta.env.VITE_SIGNUP_METRICS_ENABLED !== "true" ||
      typeof window === "undefined" ||
      navigator.doNotTrack === "1" ||
      ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl === true)
    ) {
      return;
    }
    const base = import.meta.env.VITE_SIGNUP_METRICS_API_URL;
    if (!base) {
      return;
    }
    const endpoint = new URL("/auth/signup-metrics", base);
    if (endpoint.origin !== "https://api.corely.one" && endpoint.hostname !== "localhost") {
      return;
    }
    if (endpoint.username || endpoint.password) {
      return;
    }
    void fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      keepalive: true,
      body: JSON.stringify({ surface, stage }),
    }).catch(() => undefined);
  } catch {
    // Telemetry must never affect rendering, submission, or navigation.
  }
}

// One submit can fire one invalid event per failing field in the same turn.
export function invalidAttempt(surface: SignupMetric["surface"], onAttempt?: () => void) {
  let pending = false;
  return () => {
    if (pending) {
      return;
    }
    pending = true;
    // Chromium can run microtasks between native invalid events on one submit.
    setTimeout(() => {
      pending = false;
    }, 0);
    countSignup(surface, "validation_error");
    onAttempt?.();
  };
}
