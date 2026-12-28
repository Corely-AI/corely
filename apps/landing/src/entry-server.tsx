import { coachingAlternates, coachingRoute } from "./modules/coaching/coaching-routes";
import { BlogResponseContext, type BlogResponse } from "./modules/blog/blog-response";
import { safeJson, siteStructuredData } from "./shared/seo/site-structured-data";
import { siteConfig } from "./shared/lib/site";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { AppRoutes } from "./app/router";
import { headTags, type PageMetadata } from "./shared/seo/head-tags";
import { blogShellMetadata, pageMetadata } from "./shared/seo/pages";

function renderHead(metadata: PageMetadata) {
  const { title, canonical, names, properties } = headTags(metadata);
  return (
    <head>
      <meta charSet="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>{title}</title>
      {canonical ? <link rel="canonical" href={canonical} /> : null}
      {Object.entries(names).map(([name, content]) =>
        content ? <meta key={name} name={name} content={content} /> : null
      )}
      {Object.entries(properties).map(([property, content]) =>
        content ? <meta key={property} property={property} content={content} /> : null
      )}
      {Object.entries(metadata.alternates ?? {}).map(([locale, path]) => (
        <link
          key={locale}
          rel="alternate"
          hrefLang={locale}
          href={new URL(path, siteConfig.siteUrl).href}
        />
      ))}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJson(siteStructuredData()) }}
      />
      <meta name="theme-color" content="#0f172a" />
      <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
      <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
      <link rel="manifest" href="/site.webmanifest" />
    </head>
  );
}

/** Returns the complete HTML document for one route. Called by the Vite build and dev server. */
export function renderPage(
  route: string,
  input?: {
    blog: BlogResponse;
    metadata: PageMetadata;
    language?: string;
    structuredData?: unknown;
  }
) {
  const coaching = coachingRoute(route);
  const metadata: PageMetadata | undefined =
    input?.metadata ??
    (coaching
      ? {
          ...pageMetadata["/coaching"],
          ...coaching.copy.meta,
          canonicalPath: route,
          alternates: coachingAlternates,
        }
      : route === "/blog"
        ? blogShellMetadata
        : pageMetadata[route as keyof typeof pageMetadata]);
  if (!metadata) {
    throw new Error(`No metadata for ${route} in src/shared/seo/pages.ts.`);
  }
  // The static blog entry gives Vite the client asset URLs for runtime rendering.
  const app =
    route === "/blog" && !input
      ? ""
      : renderToString(
          <StaticRouter location={route}>
            <BlogResponseContext.Provider value={input?.blog ?? null}>
              <AppRoutes />
            </BlogResponseContext.Provider>
          </StaticRouter>
        );
  const html = renderToStaticMarkup(
    <html lang={input?.language ?? coaching?.locale ?? "en"}>
      {renderHead(metadata)}
      <body>
        <div id="root" dangerouslySetInnerHTML={{ __html: app }} />
        {input && (
          <script
            id="blog-response"
            type="application/json"
            dangerouslySetInnerHTML={{ __html: safeJson(input.blog) }}
          />
        )}
        {input?.structuredData != null && (
          <script
            id="jsonld-blog-post"
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: safeJson(input.structuredData) }}
          />
        )}
        <script type="module" src="/src/main.tsx" />
      </body>
    </html>
  );
  return `<!doctype html>\n${html}\n`;
}
