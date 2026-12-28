import { BlogResponseContext, type BlogResponse } from "./modules/blog/blog-response";
import { createRoot, hydrateRoot } from "react-dom/client";
import { mountAnalyticsPreferences } from "@/shared/lib/analytics-preferences";
import App from "./App";
import "./index.css";

const updatePreferenceCopy = mountAnalyticsPreferences({
  promptBeforeChoice: false,
  // The React footer places the button itself, after hydration.
  settingsSlot: null,
});
const root = document.getElementById("root");
if (!root) {
  throw new Error("The landing page is missing its React root.");
}
const initialBlog = document.getElementById("blog-response")?.textContent;
const app = (
  <BlogResponseContext.Provider
    value={initialBlog ? (JSON.parse(initialBlog) as BlogResponse) : null}
  >
    <App updatePreferenceCopy={updatePreferenceCopy} />
  </BlogResponseContext.Provider>
);
if (root.hasChildNodes()) {
  hydrateRoot(root, app);
} else {
  createRoot(root).render(app);
}
