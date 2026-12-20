import React from "react";
import { Navigate } from "react-router-dom";
const CrmDashboardPage = React.lazy(() => import("./screens/CrmDashboardPage"));
const DealsPage = React.lazy(() => import("./screens/DealsPage"));
const NewDealPage = React.lazy(() => import("./screens/NewDealPage"));
const DealDetailPage = React.lazy(() => import("./screens/DealDetailPage"));
const ActivitiesPage = React.lazy(() => import("./screens/ActivitiesPage"));
const NewActivityPage = React.lazy(() => import("./screens/NewActivityPage"));
const LeadsPage = React.lazy(() => import("./screens/LeadsPage"));
const NewLeadPage = React.lazy(() => import("./screens/NewLeadPage"));
const LeadDetailPage = React.lazy(() => import("./screens/LeadDetailPage"));
const SequencesPage = React.lazy(() => import("./screens/SequencesPage"));
const NewSequencePage = React.lazy(() => import("./screens/NewSequencePage"));
const SequenceDetailPage = React.lazy(() => import("./screens/SequenceDetailPage"));
const CrmEmailSettingsPage = React.lazy(() => import("./screens/CrmEmailSettingsPage"));
const CrmReportsPage = React.lazy(() => import("./screens/crm-reports-page"));
const CrmCalendarPage = React.lazy(() => import("./screens/crm-calendar-page"));
const CrmMailPage = React.lazy(() => import("./screens/crm-mail-page"));
const CrmSearchPage = React.lazy(() => import("./screens/crm-search-page"));
const CrmFavoritesPage = React.lazy(() => import("./screens/crm-favorites-page"));
const CrmNotePage = React.lazy(() => import("./screens/crm-note-page"));
const CrmExportsPage = React.lazy(() => import("./screens/crm-exports-page"));
const CrmExportDetailPage = React.lazy(() => import("./screens/crm-export-detail-page"));
const CrmImportsPage = React.lazy(() => import("./screens/crm-imports-page"));
const CrmImportUploadPage = React.lazy(() => import("./screens/crm-import-upload-page"));
const CrmImportDetailPage = React.lazy(() => import("./screens/crm-import-detail-page"));
const CrmSegmentsPage = React.lazy(() => import("./screens/crm-segments-page"));
const CrmSegmentDetailPage = React.lazy(() => import("./screens/crm-segment-detail-page"));
const CrmMailBatchesPage = React.lazy(() => import("./screens/crm-mail-batches-page"));
const CrmMailBatchNewPage = React.lazy(() => import("./screens/crm-mail-batch-new-page"));
const CrmMailBatchDetailPage = React.lazy(() => import("./screens/crm-mail-batch-detail-page"));
const CrmSuppressionsPage = React.lazy(() => import("./screens/crm-suppressions-page"));
const CompaniesPage = React.lazy(() => import("./screens/companies-page"));
const CompanyFormPage = React.lazy(() => import("./screens/company-form-page"));
const CompanyDetailPage = React.lazy(() => import("./screens/company-detail-page"));
const ContactsPage = React.lazy(() => import("./screens/ContactsPage"));
const ContactFormPage = React.lazy(() => import("./screens/ContactFormPage"));
const ContactDetailPage = React.lazy(() => import("./screens/ContactDetailPage"));
const AccountsPage = React.lazy(() => import("./screens/AccountsPage"));
const AccountDetailPage = React.lazy(() => import("./screens/AccountDetailPage"));
const AccountFormPage = React.lazy(() => import("./screens/AccountFormPage"));

export const crmRoutes = [
  { path: "/crm/reports", permission: "crm.reports.read", element: <CrmReportsPage /> },
  { path: "/crm/calendar", permission: "crm.calendar.read", element: <CrmCalendarPage /> },
  { path: "/crm/mail", permission: "crm.deals.read", element: <CrmMailPage /> },
  { path: "/crm/search", permission: "crm.deals.read", element: <CrmSearchPage /> },
  { path: "/crm/favorites", permission: "crm.deals.read", element: <CrmFavoritesPage /> },
  { path: "/crm/notes/:id", permission: "crm.activities.read", element: <CrmNotePage /> },
  { path: "/crm/exports", permission: "crm.exports.manage", element: <CrmExportsPage /> },
  { path: "/crm/exports/:id", permission: "crm.exports.manage", element: <CrmExportDetailPage /> },
  { path: "/crm/imports", permission: "crm.imports.manage", element: <CrmImportsPage /> },
  { path: "/crm/imports/new", permission: "crm.imports.manage", element: <CrmImportUploadPage /> },
  { path: "/crm/imports/:id", permission: "crm.imports.manage", element: <CrmImportDetailPage /> },
  {
    path: "/crm/segments",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <CrmSegmentsPage />,
  },
  {
    path: "/crm/segments/:id",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <CrmSegmentDetailPage />,
  },
  // Batch pages also check crm.mail.send and crm.deals.read in the page.
  {
    path: "/crm/mail-batches",
    permission: "crm.mail.batch",
    partyPermission: "party.customers.read",
    element: <CrmMailBatchesPage />,
  },
  {
    path: "/crm/mail-batches/new",
    permission: "crm.mail.batch",
    partyPermission: "party.customers.read",
    element: <CrmMailBatchNewPage />,
  },
  {
    path: "/crm/mail-batches/:id",
    permission: "crm.mail.batch",
    partyPermission: "party.customers.read",
    element: <CrmMailBatchDetailPage />,
  },
  {
    path: "/crm/suppressions",
    permission: "crm.audience.manage",
    element: <CrmSuppressionsPage />,
  },
  {
    path: "/crm",
    permission: "crm.deals.read",
    element: <CrmDashboardPage />,
  },
  {
    path: "/crm/overview",
    permission: "crm.deals.read",
    element: <Navigate to="/crm" replace />,
  },
  {
    path: "/crm/deals",
    permission: "crm.deals.read",
    element: <DealsPage />,
  },
  {
    path: "/crm/deals/new",
    permission: "crm.deals.manage",
    element: <NewDealPage />,
  },
  {
    path: "/crm/deals/:id",
    permission: "crm.deals.read",
    element: <DealDetailPage />,
  },
  {
    path: "/crm/activities",
    permission: "crm.activities.read",
    element: <ActivitiesPage />,
  },
  {
    path: "/crm/activities/new",
    permission: "crm.activities.manage",
    element: <NewActivityPage />,
  },
  {
    path: "/crm/leads",
    permission: "crm.deals.read",
    element: <LeadsPage />,
  },
  {
    path: "/crm/leads/new",
    permission: "crm.deals.manage",
    element: <NewLeadPage />,
  },
  {
    path: "/crm/leads/:id",
    permission: "crm.deals.read",
    element: <LeadDetailPage />,
  },
  {
    path: "/crm/contacts",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <ContactsPage />,
  },
  {
    path: "/crm/contacts/new",
    permission: "crm.deals.manage",
    partyPermission: "party.customers.manage",
    element: <ContactFormPage />,
  },
  {
    path: "/crm/contacts/:id",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <ContactDetailPage />,
  },
  {
    path: "/crm/contacts/:id/edit",
    permission: "crm.deals.manage",
    partyPermission: "party.customers.manage",
    element: <ContactFormPage />,
  },
  {
    path: "/crm/sequences",
    permission: "crm.deals.read",
    element: <SequencesPage />,
  },
  {
    path: "/crm/sequences/new",
    permission: "crm.deals.manage",
    element: <NewSequencePage />,
  },
  {
    path: "/crm/sequences/:id",
    permission: "crm.deals.read",
    element: <SequenceDetailPage />,
  },
  {
    path: "/crm/settings/email",
    permission: "crm.mailboxes.manage",
    element: <CrmEmailSettingsPage />,
  },
  { path: "/crm/deals/:id/edit", permission: "crm.deals.manage", element: <DealDetailPage /> },
  {
    path: "/crm/companies",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <CompaniesPage />,
  },
  {
    path: "/crm/companies/new",
    permission: "crm.deals.manage",
    partyPermission: "party.customers.manage",
    element: <CompanyFormPage />,
  },
  {
    path: "/crm/companies/:id",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <CompanyDetailPage />,
  },
  {
    path: "/crm/companies/:id/edit",
    permission: "crm.deals.manage",
    partyPermission: "party.customers.manage",
    element: <CompanyFormPage />,
  },
  // ── Account routes ──
  {
    path: "/crm/accounts",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <AccountsPage />,
  },
  {
    path: "/crm/accounts/new",
    permission: "crm.deals.manage",
    partyPermission: "party.customers.manage",
    element: <AccountFormPage />,
  },
  {
    path: "/crm/accounts/:id",
    permission: "crm.deals.read",
    partyPermission: "party.customers.read",
    element: <AccountDetailPage />,
  },
  {
    path: "/crm/accounts/:id/edit",
    permission: "crm.deals.manage",
    partyPermission: "party.customers.manage",
    element: <AccountFormPage />,
  },
];
