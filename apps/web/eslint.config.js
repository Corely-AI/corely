import { fileURLToPath } from "node:url";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import config from "@corely/eslint-config";

export default tseslint.config(
  { ignores: ["dist", "vite.config.ts", "tailwind.config.ts"] },
  config.base,
  config.typescript,
  config.react,
  config.test,
  {
    files: ["{app,website}/**/*.{ts,tsx}", "middleware.ts"],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: "./tsconfig.website.json",
        tsconfigRootDir: fileURLToPath(new URL(".", import.meta.url)),
      },
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    files: ["src/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./*.js", "./**/*.js", "../*.js", "../**/*.js"],
              message: "Use extensionless relative imports in TS/TSX (no .js).",
            },
            {
              group: ["@/modules/*", "@/modules/*/**"],
              message: "shared/* must not import from modules/*.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/modules/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["./*.js", "./**/*.js", "../*.js", "../**/*.js"],
              message: "Use extensionless relative imports in TS/TSX (no .js).",
            },
            {
              group: ["@/modules/*/*", "@/modules/*/*/**"],
              message: "Import other modules via their public index export.",
            },
          ],
        },
      ],
    },
  }
);
