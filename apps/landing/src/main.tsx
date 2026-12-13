import { createRoot } from "react-dom/client";
import {
  mountAnalyticsPreferences,
  officeAnalyticsNoticeLocale,
} from "@/shared/lib/analytics-preferences";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);
const updatePreferenceCopy = mountAnalyticsPreferences({ promptBeforeChoice: false });
if (updatePreferenceCopy && window.location.pathname === "/privacy") {
  const locale = officeAnalyticsNoticeLocale(
    new URLSearchParams(window.location.search).get("lang")
  );
  if (locale !== "en") {
    void import("./modules/home/home-language")
      .then(({ loadHomeCopy }) => loadHomeCopy(locale))
      .then((copy) => updatePreferenceCopy(copy, locale))
      .catch(() => undefined);
  }
}
