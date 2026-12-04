import { build } from "esbuild";
import esbuildPluginTsc from "esbuild-plugin-tsc";
await build({
  entryPoints: ["src/modules/crm/testkit/run-export-job.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outfile: "dist/crm-export-test-driver.js",
  packages: "external",
  tsconfig: "tsconfig.json",
  plugins: [esbuildPluginTsc({ force: true })],
});
