import { Route } from "react-router-dom";
import {
  FinanceDocumentRoutingPage,
  FinanceDocumentUploadPage,
} from "../../modules/finance-inbox/finance-document-routing-page";
import { FinanceInboxPage } from "../../modules/finance-inbox/finance-inbox-page";
import { FinanceInboxRecordRoute } from "../../modules/finance-inbox/finance-inbox-links";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import {
  ClaimExportPage,
  ClaimExportsPage,
  ClaimPage,
  ClaimSettingsPage,
  ClaimsListPage,
} from "../../modules/expense-claims";
import {
  ExpenseDetailPage,
  ExpensesPage,
  NewExpensePage,
  ReceiptInboxPage,
} from "../../modules/expenses";
import { ExpenseBrowserTools } from "../../modules/mcp-finance/expense-browser-tools";

/** Business expenses, and employee claims that ask for money back. */
export const expenseRoutes = (
  <>
    <Route path="/expenses" element={<ExpensesPage afterHeading={<ExpenseBrowserTools />} />} />
    <Route path="/expenses/finance-inbox" element={<FinanceInboxPage />} />
    <Route path="/expenses/finance-inbox/documents/new" element={<FinanceDocumentUploadPage />} />
    <Route
      path="/expenses/finance-inbox/documents/:source/:id"
      element={<FinanceDocumentRoutingPage />}
    />
    <Route
      path="/expenses/receipt-inbox"
      element={
        <FinanceInboxRecordRoute>
          <ReceiptInboxPage />
        </FinanceInboxRecordRoute>
      }
    />
    <Route
      path="/expenses/claims"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimsListPage key="own" />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/new"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimPage />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/review"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimsListPage key="review" view="review" />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/bookkeeping"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimsListPage key="bookkeeping" view="bookkeeping" />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/exports"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimExportsPage />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/exports/:batchId"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimExportPage />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/settings"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ClaimSettingsPage />
        </RequireSurface>
      }
    />
    <Route
      path="/expenses/claims/:id"
      element={
        <RequireSurface surfaces={["platform"]}>
          <FinanceInboxRecordRoute>
            <ClaimPage />
          </FinanceInboxRecordRoute>
        </RequireSurface>
      }
    />
    <Route path="/expenses/new" element={<NewExpensePage />} />
    <Route
      path="/expenses/:id"
      element={
        <FinanceInboxRecordRoute>
          <ExpenseDetailPage />
        </FinanceInboxRecordRoute>
      }
    />
    <Route path="/expenses/:id/edit" element={<NewExpensePage />} />
  </>
);
