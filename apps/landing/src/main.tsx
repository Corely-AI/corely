import { createRoot, hydrateRoot } from "react-dom/client";
import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import App from "./App";
import "./index.css";

const updatePreferenceCopy = mountAnalyticsPreferences({
  promptBeforeChoice: false,
  // The React footer places the button itself, after hydration.
  settingsSlot: null,
});
const root = document.getElementById("root")!;
const app = <App updatePreferenceCopy={updatePreferenceCopy} />;
if (root.hasChildNodes()) {
  hydrateRoot(root, app);
} else {
  createRoot(root).render(app);
}
