import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  { root: "./packages/data", test: { name: "data", include: ["src/**/*.spec.ts"] } },
  { extends: "./packages/web-shared/vitest.config.ts", root: "./packages/web-shared" },
  {
    extends: "./services/api/vitest.config.ts",
    root: "./services/api",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/domain/vitest.config.ts",
    root: "./packages/domain",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/contracts/vitest.config.ts",
    root: "./packages/contracts",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/kernel/vitest.config.ts",
    root: "./packages/kernel",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/core/vitest.config.ts",
    root: "./packages/core",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/prompts/vitest.config.ts",
    root: "./packages/prompts",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./apps/web/vitest.config.ts",
    root: "./apps/web",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./apps/public-web/vitest.config.ts",
    root: "./apps/public-web",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./apps/website-runtime/vitest.config.ts",
    root: "./apps/website-runtime",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/offline-core/vitest.config.ts",
    root: "./packages/offline-core",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/offline-web/vitest.config.ts",
    root: "./packages/offline-web",
    test: {
      environment: "jsdom",
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/api-client/vitest.config.ts",
    root: "./packages/api-client",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/public-api-client/vitest.config.ts",
    root: "./packages/public-api-client",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/public-urls/vitest.config.ts",
    root: "./packages/public-urls",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
  {
    extends: "./packages/web-features/vitest.config.ts",
    root: "./packages/web-features",
    test: {
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.int.test.ts",
        "**/e2e/**",
        "**/apps/e2e/**",
      ],
    },
  },
]);
