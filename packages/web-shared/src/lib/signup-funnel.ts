// Shared by the landing site and the app so both halves of the funnel agree.
export const signupSources = ["header", "hero", "coach", "team_size", "closing", "footer"] as const;
export type SignupSource = (typeof signupSources)[number];

const euHost = "https://eu.i.posthog.com";

/** Returns the approved PostHog EU project, or undefined to keep analytics off. */
export function readPostHogConfig() {
  const token = import.meta.env.VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN?.trim();
  return import.meta.env.VITE_LANDING_POSTHOG_APPROVED === "true" &&
    import.meta.env.VITE_LANDING_POSTHOG_HOST === euHost &&
    /^phc_[A-Za-z0-9]{20,}$/.test(token ?? "")
    ? { token: token as string, host: euHost }
    : undefined;
}

// A consented visit crosses to the app in the URL fragment, which browsers never
// send to servers or include in referrers.
export const visitFragmentPrefix = "#visit=";

export function visitFragment(visitId: string) {
  return visitFragmentPrefix + visitId;
}

export function readVisitFragment(hash: string) {
  const id = hash.startsWith(visitFragmentPrefix) ? hash.slice(visitFragmentPrefix.length) : "";
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : undefined;
}
