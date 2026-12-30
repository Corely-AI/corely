import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import {
  CustomerSupportPage,
  HelpdeskPage,
  type HelpdeskView,
  type CustomerSupportView,
} from "@corely/web-features/modules/helpdesk";

const page = (view: HelpdeskView) => (
  <RequireSurface surfaces={["platform"]}>
    <HelpdeskPage view={view} />
  </RequireSurface>
);

const customerPage = (view: CustomerSupportView) => (
  <RequireSurface surfaces={["platform"]}>
    <CustomerSupportPage view={view} />
  </RequireSurface>
);

/**
 * Corely Helpdesk: own tickets for everyone with access and the shared queue for support
 * agents. Backend permissions and app enablement are enforced by the API.
 */
export const helpdeskRoutes = (
  <>
    <Route path="/support" element={page("mine")} />
    <Route path="/support/new" element={page("new")} />
    <Route path="/support/tickets/:id" element={page("detail")} />
    <Route path="/support/queue" element={page("queue")} />
    <Route path="/support/report" element={page("report")} />
    <Route path="/support/customers" element={customerPage("queue")} />
    <Route path="/support/customers/settings" element={customerPage("settings")} />
    <Route path="/support/customers/new" element={customerPage("new")} />
    <Route path="/support/customers/email-intake" element={customerPage("email-intake")} />
    <Route path="/support/customers/reports" element={customerPage("reports")} />
    <Route path="/support/customers/notices/:id" element={customerPage("notice")} />
    <Route path="/support/customers/:id" element={customerPage("detail")} />
  </>
);
