import { CrmUiExtensions } from "./modules/crm/crm-ui-extensions";
import { InvoiceUiExtensions } from "@corely/invoices-ui";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { clearLegacyAnalytics } from "./app/clear-legacy-analytics";
import { receiveSignupVisit } from "./routes/auth/signup-analytics";
import "./index.css";

clearLegacyAnalytics();
// Before the router reads the address.
receiveSignupVisit();

createRoot(document.getElementById("root")!).render(
  <InvoiceUiExtensions>
    <CrmUiExtensions>
      <App />
    </CrmUiExtensions>
  </InvoiceUiExtensions>
);
