import type { PageMetadata } from "./head-tags";

/** Metadata of the prerendered React pages, by route. Read by the build and by the pages. */
export const pageMetadata = {
  "/404": {
    title: "Page not found - Corely",
    description: "The page you are looking for does not exist. Return to Corely home.",
    canonicalPath: "/404",
    noIndex: true,
  },
  "/coaching": {
    title: "Corely for coaches — Paid, signed and prepared.",
    description:
      "Coaching sessions that are paid, signed and prepared before you meet. Stripe booking, contract signing, preparation and debrief questionnaires, and one record per client.",
    canonicalPath: "/coaching",
  },
  "/company": {
    title: "Corely for companies - roles, approvals, audit",
    description:
      "Corely gives teams a shared workspace with roles, permissions, connected apps, and approval workflows.",
    canonicalPath: "/company",
  },
  "/crm": {
    title: "Corely CRM — Customer context. Clear next steps.",
    description:
      "Meet Corely CRM: connected customer records, flexible deal pipelines, follow-ups and reporting. Explore real product screenshots and request access.",
    canonicalPath: "/crm",
    image: {
      url: "/crm/pipeline.png",
      alt: "Corely CRM pipeline board with example customer opportunities.",
      width: 1800,
      height: 800,
    },
  },
  "/developers": {
    title: "Corely for developers - modular ERP architecture",
    description:
      "Corely is built for developers: modular bounded contexts, contracts-first types, ports and adapters, and reliable event workflows. Extend modules without breaking core workflows.",
    canonicalPath: "/developers",
  },
  "/freelancer": {
    title: "Corely for freelancers - invoices, expenses, taxes",
    description:
      "Corely gives freelancers a calm, AI-native ERP: invoices, expenses, tax visibility, and client management. Invite teammates and add apps in the same workspace as you grow.",
    canonicalPath: "/freelancer",
  },
  "/privacy": {
    title: "Corely Privacy Policy",
    description:
      "How Corely handles website contact details and usage data, and Gmail and Microsoft 365 data from mailboxes connected to Corely CRM.",
    canonicalPath: "/privacy",
    noIndex: true,
  },
  "/terms": {
    title: "Corely Terms of Service",
    description: "Terms for using the public Corely website, guides, and product previews.",
    canonicalPath: "/terms",
    noIndex: true,
  },
} satisfies Record<string, PageMetadata>;

/** The blog and its articles share this shell until React has loaded the posts. */
export const blogShellMetadata: PageMetadata = {
  title: "Corely Blog",
  description: "Corely posts and guides.",
};
