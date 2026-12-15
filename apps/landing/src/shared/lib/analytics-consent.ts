export type AnalyticsChoice = "accepted" | "declined";

export const consentKey = "corely-landing-analytics-choice";
const sessionKey = "corely-landing-analytics-session";
const euHost = "https://eu.i.posthog.com";

const token = import.meta.env.VITE_LANDING_POSTHOG_EU_PROJECT_TOKEN?.trim();
export const analyticsConfig =
  import.meta.env.VITE_LANDING_POSTHOG_APPROVED === "true" &&
  import.meta.env.VITE_LANDING_POSTHOG_HOST === euHost &&
  /^phc_[A-Za-z0-9]{20,}$/.test(token ?? "")
    ? { token, host: euHost }
    : undefined;

export function analyticsAvailable() {
  // The beacon transport avoids the SDK's retry queue on network failure.
  return Boolean(
    analyticsConfig && typeof navigator.sendBeacon === "function" && crypto.randomUUID
  );
}

function parseChoice(value: string | null) {
  return value === "accepted" || value === "declined" ? value : undefined;
}

function storedChoice() {
  try {
    return parseChoice(localStorage.getItem(consentKey));
  } catch {
    return undefined;
  }
}

let choice: AnalyticsChoice | undefined;
let watching = false;
let sessionId: string | undefined;
const listeners = new Set<(value: AnalyticsChoice | undefined) => void>();

function applyChoice(next: AnalyticsChoice | undefined) {
  if (next !== "accepted") {
    sessionId = undefined;
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {
      // Storage can be restricted by the browser.
    }
  }
  if (choice !== next) {
    choice = next;
    for (const listener of listeners) {
      listener(choice);
    }
  }
}

function watchChoice() {
  if (watching) {
    return;
  }
  watching = true;
  applyChoice(storedChoice());
  window.addEventListener("storage", (event) => {
    if (event.storageArea === localStorage && (event.key === consentKey || event.key === null)) {
      const next = parseChoice(event.newValue);
      // Process queued withdrawals even if a later write has already restored consent.
      applyChoice(next === "accepted" ? storedChoice() : next);
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      applyChoice(storedChoice());
    }
  });
}

export function getAnalyticsChoice() {
  watchChoice();
  return choice;
}

export function setAnalyticsChoice(next: AnalyticsChoice) {
  watchChoice();
  try {
    localStorage.setItem(consentKey, next);
  } catch {
    // When storage is unavailable, the explicit choice applies to this page.
  }
  applyChoice(next);
}

export function onAnalyticsChoice(listener: (value: AnalyticsChoice | undefined) => void) {
  watchChoice();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function startAnalyticsSession() {
  if (getAnalyticsChoice() !== "accepted") {
    return;
  }
  if (!sessionId) {
    const generated = crypto.randomUUID();
    try {
      const stored = sessionStorage.getItem(sessionKey);
      sessionId =
        stored && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(stored) ? stored : generated;
      sessionStorage.setItem(sessionKey, sessionId);
    } catch {
      sessionId = generated;
    }
  }
  return sessionId;
}
