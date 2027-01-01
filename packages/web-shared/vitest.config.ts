import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  test: {
    name: "web-shared-session",
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/native-request-signal.ts"],
    include: [
      "src/session/**/*.spec.ts",
      "src/session/**/*.spec.tsx",
      "src/shared/components/Chat.spec.tsx",
      "src/layout/**/*.spec.ts",
      "src/layout/**/*.spec.tsx",
      "src/shared/i18n/**/*.spec.ts",
      "src/shared/custom-attributes/**/*.spec.tsx",
      "src/shared/lib/money-amount.spec.ts",
      "src/shared/lib/public-urls.spec.ts",
      "src/shared/workspaces/**/*.spec.tsx",
    ],
  },
  resolve: {
    alias: {
      "@corely/contracts": path.resolve(__dirname, "../contracts/src"),
      "@corely/ui": path.resolve(__dirname, "../ui/src"),
      "@corely/web-shared": path.resolve(__dirname, "src"),
    },
  },
});
