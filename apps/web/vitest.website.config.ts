import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@website": path.resolve(__dirname, "./website"),
      "@corely/api-client": path.resolve(__dirname, "../../packages/api-client/src"),
      "@corely/contracts": path.resolve(__dirname, "../../packages/contracts/src"),
      "@corely/public-api-client": path.resolve(__dirname, "../../packages/public-api-client/src"),
      "@corely/public-urls": path.resolve(__dirname, "../../packages/public-urls/src"),
      "@corely/website-blocks": path.resolve(__dirname, "../../packages/website-blocks/src"),
    },
  },
  test: {
    name: "web-website",
    environment: "node",
    include: ["website/**/*.spec.ts", "website/**/*.spec.tsx"],
  },
});
