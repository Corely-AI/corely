export const siteConfig = {
  name: "Corely",
  description: "Corely is a workspace for running your business with connected apps.",
  contactEmail: "hi@corely.one",
  siteUrl: import.meta.env?.VITE_SITE_URL || "https://corely.one",
  social: {
    github: "https://github.com/Corely-AI/corely",
    docs: "https://corely-96b9fe9c.mintlify.dev/",
  },
};

export const primaryNav = [
  { label: "Freelancer", href: "/freelancer" },
  { label: "Company", href: "/company" },
  { label: "CRM", href: "/crm" },
  { label: "Coaching", href: "/coaching" },
  { label: "Developers", href: "/developers" },
  { label: "Blog", href: "/blog" },
];

export const footerNav = {
  product: [
    { label: "Freelancer", href: "/freelancer" },
    { label: "Company", href: "/company" },
    { label: "CRM", href: "/crm" },
    { label: "Coaching", href: "/coaching" },
  ],
  platform: [
    { label: "Developers", href: "/developers" },
    { label: "Request access", href: "mailto:hello@corely.one" },
    { label: "GitHub", href: "https://github.com/Corely-AI/corely" },
  ],
  legal: [
    { label: "Privacy", href: "/privacy" },
    { label: "Terms", href: "/terms" },
  ],
};
