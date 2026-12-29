import { siteConfig } from "../lib/site";

export function siteStructuredData(contactEmail = siteConfig.contactEmail) {
  const absolute = (path: string) => new URL(path, siteConfig.siteUrl).href;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": absolute("/#organization"),
        name: siteConfig.name,
        url: absolute("/"),
        logo: absolute("/og-corely.png"),
        description: siteConfig.description,
        email: contactEmail,
        sameAs: [siteConfig.social.github],
      },
      {
        "@type": "WebSite",
        "@id": absolute("/#website"),
        name: siteConfig.name,
        url: absolute("/"),
        description: siteConfig.description,
        publisher: { "@id": absolute("/#organization") },
      },
    ],
  };
}

export const safeJson = (value: unknown) => JSON.stringify(value).replace(/</g, "\u003c");
