import { URL } from "node:url";
import { readFile } from "node:fs/promises";
import { renderBlog, renderSitemap } from "../server-dist/blog-runtime.js";

const blogEntry = new URL("../dist/blog.html", import.meta.url);
// Kept out of dist, because Vercel would serve a built /sitemap.xml instead of this function.
const sitemapEntry = new URL("../assets/sitemap.xml", import.meta.url);

export default async function blog(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const url = new URL(request.url, "https://corely.one");
  let status = 200;
  let body;
  let contentType = "text/html";
  try {
    if (url.pathname === "/sitemap.xml" || url.searchParams.get("__kind") === "sitemap") {
      contentType = "application/xml";
      body = await renderSitemap(await readFile(sitemapEntry, "utf8"));
    } else {
      let path = url.pathname;
      if (path === "/api/blog") {
        const segment = url.searchParams.get("__segment");
        path =
          url.searchParams.get("__kind") === "post" && segment
            ? "/blog/" + encodeURIComponent(segment)
            : "/blog";
      }
      url.searchParams.delete("__kind");
      url.searchParams.delete("__segment");
      const [rendered, template] = await Promise.all([
        renderBlog(path + url.search),
        readFile(blogEntry, "utf8"),
      ]);
      status = rendered.status;
      const assets = template.match(
        /<script type="module"[^>]*><\/script>|<link rel="(?:modulepreload|stylesheet)"[^>]*>/g
      );
      if (!assets?.some((tag) => tag.startsWith("<script"))) {
        throw new Error("The built blog template has no client asset references.");
      }
      body = rendered.html.replace(
        '<script type="module" src="/src/main.tsx"></script>',
        assets.join("\n")
      );
    }
  } catch {
    status = 503;
    contentType = "text/plain";
    body = "The requested page is temporarily unavailable.";
  }

  response
    .writeHead(status, {
      "Content-Type": contentType + "; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=0, s-maxage=60" : "no-store",
    })
    .end(request.method === "HEAD" ? undefined : body);
}
