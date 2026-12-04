import { readFileSync } from "node:fs";
import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { createBaseViteConfig } from "@corely/vite-config";

const pages = [
  "index.html",
  "secondary-pages.html",
  "crm.html",
  "guides/from-spreadsheets-to-connected-workflows.html",
  "guides/self-hosting-business-apps-checklist.html",
  "guides/customer-details-to-invoice-draft.html",
];
const guidePages = new Set(pages.filter((page) => page.startsWith("guides/")));

function homepageSections(): Plugin {
  const homepage = path.resolve(__dirname, "index.html");
  const directory = path.resolve(__dirname, "src/modules/home/sections");

  return {
    name: "homepage-sections",
    transformIndexHtml: {
      order: "pre",
      handler(html, context) {
        if (path.resolve(context.filename) !== homepage) {
          return html;
        }
        return html.replace(/^( *)<!-- landing:([a-z-]+) -->$/gm, (_, indent, name) => {
          const section = readFileSync(path.join(directory, `${name}.html`), "utf8").trimEnd();
          return section.replace(/^/gm, indent);
        });
      },
    },
    handleHotUpdate({ file, server }) {
      if (path.dirname(path.resolve(file)) === directory) {
        server.ws.send({ type: "full-reload", path: "/" });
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
            pathname === "/crm"
              ? "/crm.html"
              : guidePages.has(guide)
                ? `/${guide}`
                : "/secondary-pages.html";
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

export default defineConfig(() => {
  const baseConfig = createBaseViteConfig({
    port: 8081,
    plugins: [react(), homepageSections(), secondaryPagesFallback()],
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
      rollupOptions: {
        ...baseConfig.build?.rollupOptions,
        input: pages.map((page) => path.resolve(__dirname, page)),
        output: {
          ...baseConfig.build?.rollupOptions?.output,
          manualChunks(id) {
            if (!id.includes("node_modules")) {
              return;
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
