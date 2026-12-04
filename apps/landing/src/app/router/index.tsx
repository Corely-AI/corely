import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "@/app/AppShell";
import { FreelancerPage } from "@/modules/freelancer";
import { CompanyPage } from "@/modules/company";
import { CrmPage } from "@/modules/crm";
import { DevelopersPage } from "@/modules/developers";
import { PrivacyPage, TermsPage } from "@/modules/legal";
import { BlogPage, BlogPostPage } from "@/modules/blog";
import { NotFoundPage } from "@/modules/not-found";
import { ScrollToTop } from "./ScrollToTop";

export const Router = () => (
  <BrowserRouter>
    <ScrollToTop />
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/freelancer" element={<FreelancerPage />} />
        <Route path="/company" element={<CompanyPage />} />
        <Route path="/crm" element={<CrmPage />} />
        <Route path="/developers" element={<DevelopersPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/blog" element={<BlogPage />} />
        <Route path="/blog/:slug" element={<BlogPostPage />} />
        <Route
          path="/guides/time-tracking-and-invoicing-for-freelancers"
          element={<Navigate to="/blog/time-tracking-and-invoicing-for-freelancers" replace />}
        />
        <Route path="/404" element={<NotFoundPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  </BrowserRouter>
);
