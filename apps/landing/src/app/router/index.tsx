import React, { useEffect } from "react";
import { BrowserRouter, matchPath, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppShell } from "@/app/AppShell";
import { FreelancerPage } from "@/modules/freelancer";
import { CompanyPage } from "@/modules/company";
import { CrmPage } from "@/modules/crm";
import { CoachingPage } from "@/modules/coaching";
import { DevelopersPage } from "@/modules/developers";
import { PrivacyPage, TermsPage } from "@/modules/legal";
import { BlogPage, BlogPostPage } from "@/modules/blog";
import { NotFoundPage } from "@/modules/not-found";
import {
  officeAnalyticsNoticeLocale,
  type mountAnalyticsPreferences,
} from "@/shared/lib/analytics-preferences";
import { ScrollToTop } from "./ScrollToTop";

type RouterProps = { updatePreferenceCopy?: ReturnType<typeof mountAnalyticsPreferences> };

function AnalyticsPreferenceLocale({ updatePreferenceCopy }: RouterProps) {
  const { pathname, search } = useLocation();
  const locale = matchPath("/privacy", pathname)
    ? officeAnalyticsNoticeLocale(new URLSearchParams(search).get("lang"))
    : "en";

  useEffect(() => {
    if (!updatePreferenceCopy) {
      return;
    }

    updatePreferenceCopy((source) => source, "en");
    if (locale === "en") {
      return;
    }

    let active = true;
    void import("@/modules/home/home-language")
      .then(({ loadHomeCopy }) => loadHomeCopy(locale))
      .then((copy) => {
        if (active) {
          updatePreferenceCopy(copy, locale);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [locale, updatePreferenceCopy]);

  return null;
}

/** Every page, without a router: the browser and the HTML build each bring their own. */
export const AppRoutes = ({ updatePreferenceCopy }: RouterProps) => (
  <>
    <AnalyticsPreferenceLocale updatePreferenceCopy={updatePreferenceCopy} />
    <ScrollToTop />
    {/* Paths match case-sensitively, as they do on the server. */}
    <Routes>
      <Route element={<AppShell />}>
        <Route caseSensitive path="/freelancer" element={<FreelancerPage />} />
        <Route caseSensitive path="/company" element={<CompanyPage />} />
        <Route caseSensitive path="/crm" element={<CrmPage />} />
        <Route caseSensitive path="/coaching" element={<CoachingPage />} />
        <Route caseSensitive path="/de/coaching" element={<CoachingPage />} />
        <Route caseSensitive path="/vi/coaching" element={<CoachingPage />} />
        <Route caseSensitive path="/developers" element={<DevelopersPage />} />
        <Route caseSensitive path="/privacy" element={<PrivacyPage />} />
        <Route caseSensitive path="/terms" element={<TermsPage />} />
        <Route caseSensitive path="/blog" element={<BlogPage />} />
        <Route caseSensitive path="/blog/:slug" element={<BlogPostPage />} />
        <Route
          path="/guides/time-tracking-and-invoicing-for-freelancers"
          element={<Navigate to="/blog/time-tracking-and-invoicing-for-freelancers" replace />}
        />
        <Route path="/404" element={<NotFoundPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  </>
);

export const Router = (props: RouterProps) => (
  <BrowserRouter>
    <AppRoutes {...props} />
  </BrowserRouter>
);
