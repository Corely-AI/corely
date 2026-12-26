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
      <meta name="theme-color" content="#0f172a" />
      <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
      <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
      <link rel="manifest" href="/site.webmanifest" />
    </head>
  );
}

/** Returns the complete HTML document for one route. Called by the Vite build and dev server. */
export function renderPage(route: string) {
  const metadata: PageMetadata | undefined =
    route === "/blog" ? blogShellMetadata : pageMetadata[route as keyof typeof pageMetadata];
  if (!metadata) {
    throw new Error(`No metadata for ${route} in src/shared/seo/pages.ts.`);
  }
  // Posts come from the public CMS, so the blog starts as an empty root.
  const app =
    route === "/blog"
      ? ""
      : renderToString(
          <StaticRouter location={route}>
            <AppRoutes />
          </StaticRouter>
        );
  const html = renderToStaticMarkup(
    <html lang="en">
      {renderHead(metadata)}
      <body>
        <div id="root" dangerouslySetInnerHTML={{ __html: app }} />
        <script type="module" src="/src/main.tsx" />
      </body>
    </html>
  );
  return `<!doctype html>\n${html}\n`;
}
