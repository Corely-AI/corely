import { createRoot } from "react-dom/client";
import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import App from "./App";
import "./index.css";

const updatePreferenceCopy = mountAnalyticsPreferences({ promptBeforeChoice: false });
createRoot(document.getElementById("root")!).render(
  <App updatePreferenceCopy={updatePreferenceCopy} />
);
