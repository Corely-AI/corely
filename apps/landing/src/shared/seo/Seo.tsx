import { useEffect } from "react";
import { headTags, type PageMetadata } from "./head-tags";

function setMetaTag(attribute: "name" | "property", key: string, content: string | undefined) {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (!content) {
    element?.remove();
    return;
  }
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(attribute, key);
    document.head.appendChild(element);
  }
  element.setAttribute("content", content);
}

function setCanonical(url: string | undefined) {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!url) {
    link?.remove();
    return;
  }
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", url);
}

/** Keeps the head current while React navigates. The HTML response already carries the same tags. */
export function Seo(metadata: PageMetadata) {
  useEffect(() => {
    const { title, canonical, names, properties } = headTags(metadata);
    document.title = title;
    setCanonical(canonical);
    document.head
      .querySelectorAll('link[rel="alternate"][hreflang]')
      .forEach((link) => link.remove());
    for (const [locale, path] of Object.entries(metadata.alternates ?? {})) {
      const link = document.createElement("link");
      link.rel = "alternate";
      link.hreflang = locale;
      link.href = new URL(path, canonical).href;
      document.head.appendChild(link);
    }
    for (const [key, content] of Object.entries(names)) {
      setMetaTag("name", key, content);
    }
    for (const [key, content] of Object.entries(properties)) {
      setMetaTag("property", key, content);
    }
  });

  return null;
}
