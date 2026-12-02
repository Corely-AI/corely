export function blogPostPath(slug: string): string {
  // Browsers normalize whole dot segments in paths, even when percent-encoded.
  return slug === "." || slug === ".."
    ? `/blog/article?slug=${slug}`
    : `/blog/${encodeURIComponent(slug)}`;
}

export function blogPostSlug(pathname: string, search: string): string {
  const segment = pathname.match(/^\/blog\/([^/]+)\/*$/i)?.[1];
  if (!segment) {
    return "";
  }

  if (segment === "article") {
    const slug = new URLSearchParams(search).get("slug");
    if (slug === "." || slug === "..") {
      return slug;
    }
  }

  try {
    // Decode the URL segment once to distinguish a literal "%2F" from a slash.
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}
