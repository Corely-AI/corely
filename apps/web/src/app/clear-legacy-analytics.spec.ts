import { afterEach, expect, it } from "vitest";
import { clearLegacyAnalytics } from "./clear-legacy-analytics";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it("removes the old PostHog identifiers and keeps everything else", () => {
  document.cookie = "ph_phc_Synthetic_posthog=legacy; Path=/";
  document.cookie = "corely-session=keep; Path=/";
  localStorage.setItem("ph_phc_Synthetic_posthog", "legacy");
  localStorage.setItem("corely-theme", "keep");
  sessionStorage.setItem("ph_phc_Synthetic_window_id", "legacy");
  clearLegacyAnalytics();
  expect(document.cookie).toBe("corely-session=keep");
  expect(Object.keys(localStorage)).toEqual(["corely-theme"]);
  expect(Object.keys(sessionStorage)).toEqual([]);
});
