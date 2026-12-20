/**
 * Renders the localized 1200×630 Corely Office share images from the landing copy.
 *
 *   pnpm --filter @corely/landing exec tsx scripts/render-office-share-images.ts
 *
 * Output: apps/landing/assets/public/office/corely-office-{vi,de,en}.png, served at /office/….
 * Add --preview to generate the separately bundled bookkeeping preview images.
 */
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  officeLocales,
  officeService,
  officeSocialImage,
} from "../src/modules/office/office-content";
import { officeCopy, officeMonthlyCopy } from "../src/modules/office/render-office-page";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const preview = process.argv.includes("--preview");
const output = path.join(root, "apps/landing/assets", preview ? "office-preview" : "public/office");
// Inline the brand mark: pages loaded with setContent cannot read file:// URLs.
const mark = `data:image/png;base64,${readFileSync(
  path.join(root, "assets/corely_brand_images/corely_128x128.png")
).toString("base64")}`;

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function template(locale: (typeof officeLocales)[number]) {
  const { hero } = officeCopy[locale];
  const monthly = preview ? officeMonthlyCopy[locale] : undefined;
  const heading = monthly?.heading ?? hero.heading;
  const eyebrow = monthly?.eyebrow ?? hero.eyebrow;
  const facts = (monthly?.how.steps.map(({ title }) => title) ?? hero.facts)
    .map((fact) => `<li><span class="check">✓</span>${escapeHtml(fact)}</li>`)
    .join("");
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 1200px; height: 630px; font-family: Inter, "Helvetica Neue", Arial, sans-serif;
    background: linear-gradient(120deg, #0f172a 0%, #13243d 62%, #0b4a6f 100%); color: #fff;
    padding: 64px 72px; display: flex; flex-direction: column; }
  .top { display: flex; align-items: center; gap: 14px; }
  .mark { width: 46px; height: 46px; background: url("${mark}") center / 235% no-repeat; }
  .name { font-size: 30px; font-weight: 700; letter-spacing: -0.03em; }
  .pill { margin-left: 8px; padding: 6px 14px; border-radius: 999px; background: #0ea5e933;
    color: #bae6fd; font-size: 18px; font-weight: 600; }
  h1 { margin-top: 48px; font-size: 58px; line-height: 1.1; letter-spacing: -0.035em;
    font-weight: 700; max-width: 1000px; }
  h1 span { display: block; color: #bae6fd; }
  ul { list-style: none; padding: 0; margin-top: auto; display: flex; gap: 18px; }
  li { flex: 1; display: flex; gap: 12px; align-items: flex-start; padding: 18px 20px;
    border-radius: 16px; background: #ffffff12; border: 1px solid #ffffff24;
    font-size: 21px; line-height: 1.35; color: #e2e8f0; }
  .check { color: #38bdf8; font-weight: 700; }
  .url { position: absolute; right: 72px; top: 70px; font-size: 20px; color: #94a3b8; }
</style></head><body>
  <div class="top"><span class="mark"></span><span class="name">Corely Office</span>
    <span class="pill">${escapeHtml(eyebrow.split("·").pop()?.trim() ?? "")}</span></div>
  <span class="url">corely.one</span>
  <h1>${escapeHtml(heading)}${monthly ? ` <span>${escapeHtml(monthly.price)}</span>` : ""}</h1>
  <ul>${facts}</ul>
</body></html>`;
}

mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: officeService.socialImage.width, height: officeService.socialImage.height },
});
for (const locale of officeLocales) {
  await page.setContent(template(locale), { waitUntil: "load" });
  const file = path.join(output, path.basename(officeSocialImage(locale, preview)));
  await page.screenshot({ path: file, type: "png" });
  process.stdout.write(`Wrote ${path.relative(root, file)}\n`);
}
await browser.close();
