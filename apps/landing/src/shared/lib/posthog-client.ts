import posthog, { type PostHogConfig } from "posthog-js";

export function initializePostHog(options: Partial<PostHogConfig> = {}) {
  const key = import.meta.env.VITE_POSTHOG_KEY;
  if (key) {
    posthog.init(key, {
      api_host: import.meta.env.VITE_POSTHOG_HOST || "https://us.i.posthog.com",
      person_profiles: "identified_only",
      ...options,
    });
  }
}
