export const siteConfig = {
  name: "Corely",
  tagline: "Run your business, clearly.",
  description: "Public-facing pages for portfolios, rentals, blog, and CMS content.",
  siteUrl: process.env.CORELY_WEBSITE_ORIGIN || "https://app.corely.one",
  rootDomain: process.env.NEXT_PUBLIC_ROOT_DOMAIN || "my.corely.one",
  appUrl: process.env.NEXT_PUBLIC_APP_URL || "https://app.corely.one",
  defaultOgImage: "/og-corely.png",
};
