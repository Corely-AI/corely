import { readPostHogConfig } from "@corely/web-shared/lib/signup-funnel.ts";

export type AnalyticsChoice = "accepted" | "declined";

export const consentKey = "corely-landing-analytics-choice-v2";
// Covered Office only. An earlier decline still applies; an earlier acceptance is asked again.
const officeConsentKey = "corely-landing-analytics-choice";
const sessionKey = "corely-landing-analytics-session";

export const analyticsConfig = readPostHogConfig();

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
    // Accepting here removes the old key, so a value there was written later by a tab still
    // running the earlier release. Its decline wins. Its acceptance covers Office only, and may
    // follow a decline, so ask again.
    const earlier = parseChoice(localStorage.getItem(officeConsentKey));
    const current = parseChoice(localStorage.getItem(consentKey));
    if (earlier) {
      return earlier === "declined" || current === "declined" ? "declined" : undefined;
    }
    return current;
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
    } else if (event.storageArea === localStorage && event.key === officeConsentKey) {
      applyChoice(event.newValue === "declined" ? "declined" : storedChoice());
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
    if (next === "accepted") {
      localStorage.removeItem(officeConsentKey);
    } else {
      // The earlier release must also see this decline if the site is rolled back.
      localStorage.setItem(officeConsentKey, next);
    }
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
