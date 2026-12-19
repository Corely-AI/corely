export const siteConfig = {
  name: "Corely",
  tagline: "Run your business, clearly.",
  description: "Corely connects solo and team operations in one workspace with the apps you need.",
  siteUrl: import.meta.env.VITE_SITE_URL || "https://corely.one",
  social: {
    github: "https://github.com/Corely-AI/corely",
    docs: "https://docs.corely.one",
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
