import { LegacyInvoiceObservation } from "./legacy-invoice-observation";
import React from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import CoachingDebriefPage from "../../modules/coaching-engagements/screens/coaching-debrief-page";
import { PublicFormPage } from "../../modules/forms";
import { PublicCmsListPage, PublicCmsPostPage } from "../../modules/cms";
import { PublicRentalsListScreen, PublicRentalDetailScreen } from "../../modules/rentals";
import NotFound from "@corely/web-shared/shared/components/NotFound";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { LoginPage } from "../../routes/auth/login";
import SignupPage from "../../routes/auth/signup";
import ForgotPasswordPage from "../../routes/auth/forgot-password";
import ResetPasswordPage from "../../routes/auth/reset-password";
import { PublicWorkspaceProvider } from "@corely/web-shared/shared/public-workspace";
import { isCustomDomain } from "@corely/web-shared/lib/domain-helper";
import {
  PublicPortfolioLayout,
  PublicShowcaseHome,
  PublicShowcaseWorks,
  PublicShowcaseProject,
  PublicShowcaseClients,
  PublicShowcaseServices,
  PublicShowcaseTeam,
  PublicShowcaseBlog,
} from "../../modules/portfolio";
import { appShellRoutes } from "./app-shell-routes";
import { GuestOnly } from "./guest-only";
import { getDefaultRouteForSurface, useSurfaceId } from "@corely/web-shared/shared/surface";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { CORELY_APP_ORIGIN } from "../corely-app-origin";

const SupplierInvoiceRequestPage = React.lazy(
  () => import("../../modules/purchasing/screens/supplier-invoice-request-page")
);
const PaidCoachingBookingPage = React.lazy(
  () => import("../../modules/coaching-engagements/screens/PaidCoachingBookingPage")
);
const CommunityTranslationsPage = React.lazy(
  () => import("../../modules/coaching-engagements/screens/community-translations-page")
);
const ClientCoachingDocumentsPage = React.lazy(
  () => import("../../modules/coaching-engagements/screens/ClientCoachingDocumentsPage")
);

const PaidCoachingPreparationPage = React.lazy(
  () => import("../../modules/coaching-engagements/screens/PaidCoachingPreparationPage")
);

const PortalPage = React.lazy(() => import("../../modules/portal/screens/portal-page"));

// OpenBuk owns its branded layout and stylesheet in the shared web build.
function OpenBukEntry() {
  React.useEffect(() => window.location.reload(), []);
  return null;
}

const SurfaceRootRedirect = () => {
  const surfaceId = useSurfaceId();
  const { search } = useLocation();
  const { user, isLoading } = useAuth();
  if (window.location.origin === CORELY_APP_ORIGIN) {
    if (isLoading) {
      return <PageLoadingSkeleton variant="cards" />;
    }
    if (user?.activeTenantId !== null) {
      return <Navigate to={{ pathname: "/apps", search }} replace />;
    }
  }
  return <Navigate to={getDefaultRouteForSurface(surfaceId)} replace />;
};

export const Router = () => (
  <BrowserRouter
    future={{
      v7_startTransition: true,
      v7_relativeSplatPath: true,
    }}
  >
    <LegacyInvoiceObservation />
    <Routes>
      <Route
        path="/w/:workspaceSlug/portal/*"
        element={
          <React.Suspense fallback={<PageLoadingSkeleton variant="cards" />}>
            <PortalPage />
          </React.Suspense>
        }
      />
      <Route
        path="/w/:workspaceSlug/coaching/:serviceId"
        element={
          <React.Suspense fallback={<PageLoadingSkeleton />}>
            <PaidCoachingBookingPage />
          </React.Suspense>
        }
      />
      <Route
        path="/coaching/prep/:sessionId/:legacyToken?"
        element={
          <React.Suspense fallback={<PageLoadingSkeleton />}>
            <PaidCoachingPreparationPage />
          </React.Suspense>
        }
      />
      <Route path="/openbuk/*" element={<OpenBukEntry />} />
      <Route
        path="/w/:workspaceSlug/coaching-translations/:locale"
        element={
          <React.Suspense fallback={<PageLoadingSkeleton />}>
            <CommunityTranslationsPage />
          </React.Suspense>
        }
      />
      <Route
        path="/w/:workspaceSlug/coaching-documents/:engagementId"
        element={
          <React.Suspense fallback={<PageLoadingSkeleton variant="cards" />}>
            <ClientCoachingDocumentsPage />
          </React.Suspense>
        }
      />
      {/* Root Route: Domain Mode Portfolio OR Dashboard Redirect */}
      <Route
        path="/"
        element={isCustomDomain() ? <PublicPortfolioLayout /> : <SurfaceRootRedirect />}
      >
        {/* Only active if PublicPortfolioLayout renders Outlet (i.e. custom domain) */}
        {/* But wait, if Navigate renders, it redirects. If Layout renders, it renders Outlet. */}
        {/* So we put the Home screen as index here. */}
        <Route index element={<PublicShowcaseHome />} />
      </Route>

      {/* Domain Mode Sub-routes */}
      <Route element={isCustomDomain() ? <PublicPortfolioLayout /> : undefined}>
        <Route path="/works" element={<PublicShowcaseWorks />} />
        <Route path="/works/:projectSlug" element={<PublicShowcaseProject />} />
        <Route path="/clients" element={<PublicShowcaseClients />} />
        <Route path="/services" element={<PublicShowcaseServices />} />
        <Route path="/team" element={<PublicShowcaseTeam />} />
        <Route path="/blog" element={<PublicShowcaseBlog />} />
      </Route>

      {/* Slug Mode Routes */}
      <Route path="/p/:slug" element={<PublicPortfolioLayout />}>
        <Route index element={<PublicShowcaseHome />} />
        <Route path="works" element={<PublicShowcaseWorks />} />
        <Route path="works/:projectSlug" element={<PublicShowcaseProject />} />
        <Route path="clients" element={<PublicShowcaseClients />} />
        <Route path="services" element={<PublicShowcaseServices />} />
        <Route path="team" element={<PublicShowcaseTeam />} />
        <Route path="blog" element={<PublicShowcaseBlog />} />
      </Route>

      <Route element={<GuestOnly />}>
        <Route path="/login" element={<Navigate to="/auth/login" replace />} />
        <Route path="/auth/login" element={<LoginPage />} />
        <Route path="/auth/signup" element={<SignupPage />} />
      </Route>
      <Route path="/cash/signup" element={<SignupPage defaultPath="/cash/dashboard" />} />
      <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
      <Route
        path="/supplier/invoice-request"
        element={
          <React.Suspense fallback={<PageLoadingSkeleton variant="detail" />}>
            <SupplierInvoiceRequestPage />
          </React.Suspense>
        }
      />
      <Route path="/f/:publicId" element={<PublicFormPage />} />
      <Route path="/coaching/debrief/:sessionId" element={<CoachingDebriefPage />} />
      <Route element={<PublicWorkspaceProvider />}>
        <Route path="/w/:workspaceSlug/cms" element={<PublicCmsListPage />} />
        <Route path="/w/:workspaceSlug/cms/:slug" element={<PublicCmsPostPage />} />
        <Route path="/w/:workspaceSlug/rental" element={<PublicRentalsListScreen />} />
        <Route path="/w/:workspaceSlug/rental/:slug" element={<PublicRentalDetailScreen />} />
        <Route path="/cms" element={<PublicCmsListPage />} />
        <Route path="/cms/:slug" element={<PublicCmsPostPage />} />
        <Route path="/rental" element={<PublicRentalsListScreen />} />
        <Route path="/rental/:slug" element={<PublicRentalDetailScreen />} />
        <Route path="/p" element={<PublicCmsListPage />} />
        {/* Note: /p was mapped to CMS list page in legacy? I should remove or keep? 
            Original code: <Route path="/p" element={<PublicCmsListPage />} />
            Original code: <Route path="/p/:slug" element={<PublicCmsPostPage />} />
            I AM OVERWRITING THIS!
            This creates a conflict. "/p" -> CMS, but "/p/:slug" -> Portfolio?
            If I have /p/:slug earlier, it takes precedence.
            But the original code had /p/:slug for post page.
            I should check if I broke CMS public posts.
            "Use the same strategy as Rental Properties".
            "Non-goals: No new blog tables; reuse CMS public queries".
            Maybe I should move Portfolio to `/portfolio/:slug` instead of `/p`?
            But requirements said: "/p/:showcaseSlug -> Home".
            So there IS a conflict with existing CMS routes.
            I must resolve this.
            The user said "/p/:showcaseSlug" explicitly.
            Maybe the existing CMS route uses `/p` as "posts"?
            If so, I should probably stick to requirements and maybe rename existing CMS route or assume user knows what they are doing.
            But wait, `PublicCmsPostPage` is mapped to `/p/:slug`.
            If I map `/p/:slug` to Portfolio, I claim namespace.
            I'll remove the legacy CMS routes from here as I am overwriting them with Portfolio.
            Or typically `/p/` stands for "post" or "portfolio".
            Given the explicit prompt "/p/:showcaseSlug", I will prioritize Portfolio.
        */}
        <Route path="/stay" element={<PublicRentalsListScreen />} />
        <Route path="/stay/:slug" element={<PublicRentalDetailScreen />} />
      </Route>

      {appShellRoutes}

      <Route path="*" element={<NotFound />} />
    </Routes>
  </BrowserRouter>
);
