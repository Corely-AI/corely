import { siteConfig } from "@/shared/lib/site";

export interface ShareImage {
  url: string;
  alt?: string;
  width?: number;
  height?: number;
}

export interface PageMetadata {
  title: string;
  description: string;
  /** Leave out only for an HTML shell that several URLs share. */
  canonicalPath?: string;
  image?: ShareImage;
  type?: string;
  noIndex?: boolean;
  alternates?: Readonly<Record<string, string>>;
}

const logo: ShareImage = { url: "/og-corely.png", alt: "Corely logo.", width: 512, height: 512 };

/** The page's head, used for the HTML response and for navigation in the browser. */
export function headTags({
  title,
  description,
  canonicalPath,
  image = logo,
  type = "website",
  noIndex = false,
}: PageMetadata) {
  const absolute = (path: string) => new URL(path, siteConfig.siteUrl).href;
  const canonical = canonicalPath && absolute(canonicalPath);
  const imageUrl = absolute(image.url);
  const robots = noIndex ? "noindex, nofollow" : "index, follow";
  // A tag without content is left out of the HTML and removed in the browser.
  const names: Record<string, string | undefined> = {
    description,
    author: siteConfig.name,
    robots: canonical && robots,
    "twitter:card": image === logo ? "summary" : "summary_large_image",
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": imageUrl,
    "twitter:image:alt": image.alt,
  };
  const properties: Record<string, string | undefined> = {
    "og:site_name": siteConfig.name,
    "og:title": title,
    "og:description": description,
    "og:type": type,
    "og:url": canonical,
    "og:image": imageUrl,
    "og:image:width": image.width?.toString(),
    "og:image:height": image.height?.toString(),
    "og:image:alt": image.alt,
  };
  return { title, canonical, names, properties };
}
