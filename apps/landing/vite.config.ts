import { readFileSync } from "node:fs";
import { defineConfig, type Connect, type Plugin } from "vite";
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

const pages = [
  "index.html",
  "secondary-pages.html",
  "crm.html",
  "coaching.html",
  "vi/so-tay.html",
  ...officeLocales.map((locale) => officeEntries[locale]),
  "guides/from-spreadsheets-to-connected-workflows.html",
  "guides/self-hosting-business-apps-checklist.html",
  "guides/customer-details-to-invoice-draft.html",
];
const guidePages = new Set(pages.filter((page) => page.startsWith("guides/")));
const staticRoutes = new Map<string, string>([
  ["/crm", "/crm.html"],
  ["/coaching", "/coaching.html"],
  ["/vi/so-tay", "/vi/so-tay.html"],
  ...officeLocales.map((locale): [string, string] => [
    officeService.paths[locale],
    `/${officeEntries[locale]}`,
  ]),
]);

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

function secondaryPagesFallback(): Plugin {
  function mount({ middlewares }: { middlewares: Connect.Server }) {
    // Run after Vite resolves the static homepage and guides, before it serves HTML.
    return () => {
      middlewares.use((request, _response, next) => {
        const pathname = request.url?.split("?", 1)[0].replace(/\/$/, "") ?? "";
        const accept = request.headers.accept ?? "*/*";
        if (
          (request.method === "GET" || request.method === "HEAD") &&
          (accept.includes("text/html") || accept.includes("*/*")) &&
          pathname.startsWith("/") &&
          (pathname.startsWith("/blog/") || !path.posix.extname(pathname))
        ) {
          const guide = `${pathname.slice(1)}.html`;
          request.url =
            staticRoutes.get(pathname) ??
            (guidePages.has(guide) ? `/${guide}` : "/secondary-pages.html");
        }
        next();
      });
    };
  }

  return {
    name: "secondary-pages-fallback",
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

export default defineConfig(({ mode }) => {
  const preview = mode === officePreviewMode;
  const baseConfig = createBaseViteConfig({
    port: 8081,
    plugins: [react(), landingSections(preview), officePages(preview), secondaryPagesFallback()],
    aliases: {
      "@": path.resolve(__dirname, "./src"),
      "@corely/contracts": path.resolve(__dirname, "../../packages/contracts/src"),
    },
  });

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
