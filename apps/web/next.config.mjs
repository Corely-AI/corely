import { fileURLToPath } from "node:url";

const apiUrl =
  process.env.CORELY_API_BASE_URL ||
  process.env.PUBLIC_API_BASE_URL ||
  (process.env.NODE_ENV === "development" ? "http://localhost:3000" : "https://api.corely.one");
const apiHost = new URL(apiUrl).hostname;

/** @type {import("next").NextConfig} */
const config = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_WEBSITE_API_BASE_URL: apiUrl },
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  typescript: { tsconfigPath: "tsconfig.website.json" },
  eslint: { dirs: ["app", "website"] },
  transpilePackages: [
    "@corely/contracts",
    "@corely/api-client",
    "@corely/public-api-client",
    "@corely/website-blocks",
  ],
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "corely.one" },
      { protocol: "https", hostname: "**.corely.one" },
      { protocol: "https", hostname: apiHost },
      ...(process.env.NODE_ENV === "development"
        ? [
            { protocol: "http", hostname: apiHost },
            { protocol: "http", hostname: "localhost" },
          ]
        : []),
    ],
  },
  async headers() {
    return ["/sites/:path*", "/site-render/:path*"].map((source) => ({
      source,
      headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
    }));
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/assets/:path*", destination: "/_backoffice/assets/:path*" },
        { source: "/sign/receive", destination: "/_backoffice/sign/receive.html" },
        { source: "/sign/receive.html", destination: "/_backoffice/sign/receive.html" },
        { source: "/openbuk/app/:path*", destination: "/_backoffice/index.html" },
        { source: "/openbuk.html", destination: "/_backoffice/openbuk.html" },
        { source: "/openbuk/:path*", destination: "/_backoffice/openbuk.html" },
      ],
      afterFiles: [],
      fallback: [
        {
          source:
            "/((?!api(?:/|$)|sso(?:/|$)|auth/callback(?:/|$)|auth/logged-out(?:/|$)|sites(?:/|$)|site-render(?:/|$)|_next(?:/|$)|_vercel(?:/|$)|_backoffice(?:/|$)|fonts(?:/|$)|\\.well-known(?:/|$)).*)",
          destination: "/_backoffice/index.html",
        },
      ],
    };
  },
};

export default config;
