import type * as BlogRuntime from "./src/blog-runtime";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { siteConfig } from "./src/shared/lib/site";
import { safeJson, siteStructuredData } from "./src/shared/seo/site-structured-data";
import {
  build,
  createServer,
  defineConfig,
  type Connect,
  type Plugin,
  type ResolvedConfig,
  type ViteDevServer,
} from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { createBaseViteConfig } from "@corely/vite-config";
import {
  officeLocales,
  officePreviewMode,
  officeService,
  officeSocialImage,
} from "./src/modules/office/office-content";
import {
  escapeHtml,
  officeEntries,
  renderOfficePage,
} from "./src/modules/office/render-office-page";

// Every route React Router owns, plus the 404 page. The HTML entry files are placeholders.
const reactPages = [
  "404.html",
  "blog.html",
  "coaching.html",
  "de/coaching.html",
  "vi/coaching.html",
  "company.html",
  "crm.html",
  "developers.html",
  "freelancer.html",
  "privacy.html",
  "terms.html",
];
const pages = [
  "index.html",
  ...reactPages,
  "vi/so-tay.html",
  ...officeLocales.map((locale) => officeEntries[locale]),
  "guides/from-spreadsheets-to-connected-workflows.html",
  "guides/self-hosting-business-apps-checklist.html",
  "guides/customer-details-to-invoice-draft.html",
];

const sitemapFile = path.resolve(__dirname, "assets/sitemap.xml");

/** Renders the React pages to HTML, so they are complete before JavaScript runs. */
function prerenderReactPages(): Plugin {
  const routes = new Map(
    reactPages.map((page) => [path.resolve(__dirname, page), `/${page.slice(0, -".html".length)}`])
  );
  let config: ResolvedConfig;
  let server: ViteDevServer;

  return {
    name: "prerender-react-pages",
    configResolved(resolved) {
      config = resolved;
    },
    configureServer(devServer) {
      server = devServer;
    },
    async buildStart() {
      if (config.command !== "build") {
        return;
      }
      // A build has no module server of its own. This one only evaluates the server entry.
      server = await createServer({
        configFile: false,
        root: config.root,
        mode: config.mode,
        logLevel: "warn",
        appType: "custom",
        resolve: { alias: config.resolve.alias },
        esbuild: { jsx: "automatic" },
        optimizeDeps: { noDiscovery: true, include: [] },
        server: { middlewareMode: true, hmr: false, watch: null },
      });
    },
    async buildEnd() {
      if (config.command === "build") {
        await server.close();
      }
    },
    transformIndexHtml: {
      order: "pre",
      async handler(html, context) {
        const route = routes.get(path.resolve(context.filename));
        if (!route) {
          return html;
        }
        const { renderPage } = await server.ssrLoadModule("/src/entry-server.tsx");
        return renderPage(route);
      },
    },
  };
}

/** Renders the Corely Office pages from one shared template and copy source. */
function officePages(preview: boolean): Plugin {
  const entries = new Map(
    officeLocales.map((locale) => [path.resolve(__dirname, officeEntries[locale]), locale])
  );

  const previewImages = new Map(
    officeLocales.map((locale) => {
      const url = officeSocialImage(locale, true);
      return [url, path.resolve(__dirname, "assets/office-preview", path.basename(url))];
    })
  );

  return {
    name: "corely-office-pages",
    configureServer(server) {
      if (!preview) {
        return;
      }
      server.middlewares.use((request, response, next) => {
        const image = previewImages.get(request.url?.split("?")[0] ?? "");
        if (!image) {
          return next();
        }
        response.setHeader("Content-Type", "image/png");
        response.end(readFileSync(image));
      });
    },
    generateBundle() {
      if (!preview) {
        return;
      }
      for (const [url, file] of previewImages) {
        this.emitFile({ type: "asset", fileName: url.slice(1), source: readFileSync(file) });
      }
    },
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        const locale = entries.get(path.resolve(context.filename));
        return locale ? renderOfficePage(locale, preview) : html;
      },
    },
  };
}

const officeHomeCopy = {
  title: "Monthly bookkeeping in Germany from €{price}/month",
  lead: "Send receipts and sales files. Review your income and expenses in Vietnamese.",
  cta: "See how bookkeeping works",
  footer: "Corely Office · Bookkeeping in Germany",
} as const;

function landingSections(preview: boolean): Plugin {
  const directories = new Map(
    [
      ["index.html", "src/modules/home/sections"],
      ["vi/so-tay.html", "src/modules/handbook/sections"],
    ].map(([entry, directory]) => [
      path.resolve(__dirname, entry),
      path.resolve(__dirname, directory),
    ])
  );

  return {
    name: "landing-sections",
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        const directory = directories.get(path.resolve(context.filename));
        if (!directory) {
          return html;
        }
        const composed = html.replace(/^( *)<!-- landing:([a-z-]+) -->$/gm, (_, indent, name) => {
          const section = readFileSync(path.join(directory, `${name}.html`), "utf8").trimEnd();
          return section.replace(/^/gm, indent);
        });
        if (!preview || path.basename(context.filename) !== "index.html") {
          return composed;
        }

        return composed
          .replace(
            'name="robots" content="max-image-preview:large"',
            'name="robots" content="noindex, follow"'
          )
          .replace(
            /data-office-preview="(title|lead|cta|footer)"([^>]*)>[^<]+/g,
            (_, key: keyof typeof officeHomeCopy, attributes: string) => {
              const template = officeHomeCopy[key];
              const rendered = template.replace(
                "{price}",
                String(officeService.monthlyStartingPrice)
              );
              return `data-office-source="${escapeHtml(template)}"${attributes}>${escapeHtml(rendered)}`;
            }
          );
      },
    },
    handleHotUpdate({ file, server }) {
      if (Array.from(directories.values()).includes(path.dirname(path.resolve(file)))) {
        server.ws.send({ type: "full-reload" });
      }
    },
  };
}

type VercelRoute = { source: string; destination: string; permanent?: boolean };

/** Compiles the `:name` and `:name(a|b)` sources that vercel.json uses for local pages. */
function compileRoute({ source, destination, permanent }: VercelRoute) {
  const pattern = source.replace(
    /:(\w+)(?:\(([^)]+)\))?(\*)?|\./g,
    (_, name?: string, choices = "[^/]+", wildcard?: string) =>
      name ? `(?<${name}>${wildcard ? ".*" : choices})` : "\\."
  );
  const matcher = new RegExp(`^${pattern}$`);
  return {
    permanent,
    resolve(pathname: string) {
      const match = matcher.exec(pathname);
      return match && destination.replace(/:(\w+)/g, (_, name) => match.groups?.[name] ?? "");
    },
  };
}

/** Serves the local routes, redirects and 404 page of vercel.json in dev and preview. */
function vercelRoutes(): Plugin {
  const config: { redirects: VercelRoute[]; rewrites: VercelRoute[] } = JSON.parse(
    readFileSync(path.resolve(__dirname, "vercel.json"), "utf8")
  );
  const redirects = config.redirects.map(compileRoute);
  const rewrites = config.rewrites
    .filter(({ destination }) => destination.startsWith("/"))
    .map(compileRoute);

  function mount(
    middlewares: Connect.Server,
    renderNotFound: (url: string) => string | Promise<string>,
    renderCmsRoute: Connect.NextHandleFunction
  ) {
    middlewares.use((request, response, next) => {
      const [, pathname, search] = /^([^?]*)(.*)$/s.exec(request.url ?? "/") ?? [];
      for (const { permanent, resolve } of redirects) {
        const location = resolve(pathname);
        if (location) {
          response.writeHead(permanent ? 308 : 307, { Location: location + search });
          return response.end();
        }
      }
      if (pathname === "/blog" || pathname === "/sitemap.xml" || /^\/blog\/[^/]+$/.test(pathname)) {
        return renderCmsRoute(request, response, next);
      }
      for (const { resolve } of rewrites) {
        const file = resolve(pathname);
        if (file) {
          request.url = file + search;
          break;
        }
      }
      next();
    });

    // Runs after Vite has looked for a file, before it serves HTML.
    return () => {
      middlewares.use(async (request, response, next) => {
        const url = request.url ?? "/";
        const pathname = url.split("?", 1)[0];
        if (pages.includes(pathname.slice(1))) {
          return next();
        }
        try {
          const html = await renderNotFound(url);
          response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
          response.end(html);
        } catch (error) {
          next(error);
        }
      });
    };
  }

  return {
    name: "vercel-routes",
    configureServer(server) {
      const template = path.resolve(__dirname, "404.html");
      return mount(
        server.middlewares,
        (url) => server.transformIndexHtml("/404.html", readFileSync(template, "utf8"), url),
        async (request, response) => {
          try {
            const runtime = (await server.ssrLoadModule(
              "/src/blog-runtime.ts"
            )) as typeof BlogRuntime;
            const url = request.url ?? "/blog";
            if (url.startsWith("/sitemap.xml")) {
              const sitemap = readFileSync(sitemapFile, "utf8");
              response
                .writeHead(200, { "Content-Type": "application/xml; charset=utf-8" })
                .end(await runtime.renderSitemap(sitemap));
              return;
            }
            const result = await runtime.renderBlog(url);
            const html = await server.transformIndexHtml("/__blog-runtime.html", result.html, url);
            response
              .writeHead(result.status, { "Content-Type": "text/html; charset=utf-8" })
              .end(html);
          } catch {
            if (response.headersSent) {
              response.end();
              return;
            }
            response
              .writeHead(503, { "Content-Type": "text/plain; charset=utf-8" })
              .end("The requested page is temporarily unavailable.");
          }
        }
      );
    },
    configurePreviewServer(server) {
      const outDir = path.resolve(server.config.root, server.config.build.outDir);
      return mount(
        server.middlewares,
        () => readFileSync(path.join(outDir, "404.html"), "utf8"),
        async (request, response, next) => {
          if (server.config.mode === officePreviewMode) {
            if (request.url?.startsWith("/sitemap.xml")) {
              response
                .writeHead(200, { "Content-Type": "application/xml; charset=utf-8" })
                .end(readFileSync(sitemapFile));
              return;
            }
            const search = request.url?.match(/\?.*$/)?.[0] ?? "";
            request.url = "/blog.html" + search;
            return next();
          }
          try {
            const url = pathToFileURL(path.resolve(__dirname, "api/blog.mjs")).href;
            const { default: blog } = await import(url);
            await blog(request, response);
          } catch (error) {
            next(error);
          }
        }
      );
    },
  };
}

function buildBlogRuntime(mode: string): Plugin {
  return {
    name: "blog-runtime",
    apply: "build",
    async writeBundle() {
      if (mode !== officePreviewMode) {
        await build({
          root: __dirname,
          mode,
          build: { ssr: "src/blog-runtime.ts", outDir: "server-dist", emptyOutDir: true },
        });
      }
    },
  };
}

function staticSiteMetadata(): Plugin {
  return {
    name: "static-site-metadata",
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        const name = path.relative(__dirname, context.filename).replaceAll("\\", "/");
        if (name !== "index.html" && name !== "vi/so-tay.html" && !name.startsWith("guides/")) {
          return html;
        }
        const enhanced = html.replace(
          "</head>",
          `<script type="application/ld+json">${safeJson(siteStructuredData())}</script></head>`
        );
        return enhanced.replaceAll("{{site-description}}", escapeHtml(siteConfig.description));
      },
    },
  };
}

export default defineConfig(({ mode, isSsrBuild }) => {
  const preview = mode === officePreviewMode;
  const baseConfig = createBaseViteConfig({
    port: 8081,
    plugins: [
      react(),
      staticSiteMetadata(),
      landingSections(preview),
      officePages(preview),
      prerenderReactPages(),
      buildBlogRuntime(mode),
      vercelRoutes(),
    ],
    aliases: {
      "@": path.resolve(__dirname, "./src"),
      "@corely/contracts": path.resolve(__dirname, "../../packages/contracts/src"),
      "@corely/public-api-client": path.resolve(__dirname, "../../packages/public-api-client/src"),
      "@corely/api-client": path.resolve(__dirname, "../../packages/api-client/src"),
    },
  });

  if (isSsrBuild) {
    return {
      resolve: baseConfig.resolve,
      plugins: [react()],
      publicDir: false,
      ssr: {
        noExternal: ["react-router-dom", "react-router", "@remix-run/router", "@corely/web-shared"],
      },
    };
  }

  return {
    ...baseConfig,
    appType: "mpa",
    publicDir: "assets/public",
    build: {
      ...baseConfig.build,
      assetsDir: "landing-assets",
      ...(preview ? { outDir: "../../tmp/landing-office-preview", emptyOutDir: true } : {}),
      rollupOptions: {
        ...baseConfig.build?.rollupOptions,
        input: pages.map((page) => path.resolve(__dirname, page)),
        output: {
          ...baseConfig.build?.rollupOptions?.output,
          manualChunks(id) {
            if (!id.includes("node_modules")) {
              return;
            }

            if (id.includes("/posthog-js/") || id.includes("/@posthog/")) {
              return "posthog";
            }

            if (id.includes("react") || id.includes("scheduler")) {
              return "react";
            }
            if (id.includes("lucide-react")) {
              return "icons";
            }

            return "vendor";
          },
        },
      },
    },
  };
});
