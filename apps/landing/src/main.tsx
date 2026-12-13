import { createRoot } from "react-dom/client";
import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import App from "./App";
import "./index.css";

createRoot(document.getElementById("root")!).render(<App />);
mountAnalyticsPreferences();
