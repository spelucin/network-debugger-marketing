// Generates Chrome Web Store listing screenshots (1280x800) and promo tiles
// (440x280, 920x680) for the Network Decoder extension using Playwright.
//
// Usage:  node scripts/screenshots.mjs
// Env:    HEADED=1, SCREENSHOT_OUT, SCREENSHOT_PROFILE, SMOKE_IDLE_MS
//
// Launches a persistent Chromium with the built extension (dist/), drives a
// synthetic demo page that fires realistic marketing beacons (including a
// first-party Google Tag Gateway hit), opens the real side panel UI, and
// composes editorial product frames around the live extension DOM.

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.resolve(ROOT, "dist");
const FIXTURES = path.resolve(ROOT, "scripts", "fixtures");
const OUT = path.resolve(
  process.env.SCREENSHOT_OUT || path.join(ROOT, "release", "screenshots")
);
const SITE_OUT = path.resolve(
  process.env.SITE_SCREENSHOT_OUT || path.join(ROOT, "site", "screenshots")
);
const SITE_ONLY = process.argv.includes("--site-only");
const CWS_ONLY = process.argv.includes("--cws-only");
const PORT = 8091;

const PANEL_WIDTH = 456;

const SHOWCASE_CSS = `
  html, body {
    height: 100%;
    margin: 0;
    background: #101216;
    overflow: hidden;
  }
  body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) ${PANEL_WIDTH}px;
    align-items: center;
    gap: 56px;
    padding: 44px 64px;
    box-sizing: border-box;
  }
  #nd-stage {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 100%;
    max-height: 696px;
    padding: 16px 0;
    box-sizing: border-box;
    color: #eceef1;
    font-family: var(--font-ui);
  }
  .nd-stage-brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 15px;
    font-weight: 620;
    letter-spacing: -0.015em;
    color: #eceef1;
  }
  .nd-stage-brand img {
    width: 28px;
    height: 28px;
    display: block;
  }
  .nd-stage-copy {
    display: flex;
    flex-direction: column;
    gap: 18px;
    max-width: 560px;
  }
  .nd-stage-title {
    margin: 0;
    font-size: 42px;
    font-weight: 650;
    line-height: 1.08;
    letter-spacing: -0.032em;
    color: #f5f6f8;
    text-wrap: balance;
  }
  .nd-stage-desc {
    margin: 0;
    font-size: 17px;
    line-height: 1.52;
    color: #a1a7b3;
    max-width: 500px;
    text-wrap: pretty;
  }
  .nd-stage-foot {
    font-size: 13px;
    color: #767d8b;
    letter-spacing: -0.005em;
  }
  #root {
    width: ${PANEL_WIDTH}px;
    height: 712px;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid #2b2f37;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.52);
    background: var(--bg);
  }
  #root .app {
    width: 100%;
    height: 100%;
  }
`;

const LARGE_PROMO_CSS = `
  html, body {
    height: 100%;
    margin: 0;
    background: #101216;
    overflow: hidden;
  }
  body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 432px;
    align-items: center;
    gap: 40px;
    padding: 36px 44px;
    box-sizing: border-box;
  }
  #nd-stage {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 100%;
    max-height: 588px;
    padding: 10px 0;
    box-sizing: border-box;
    font-family: var(--font-ui);
  }
  .nd-stage-brand {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    font-size: 14px;
    font-weight: 620;
    letter-spacing: -0.015em;
    color: #eceef1;
  }
  .nd-stage-brand img {
    width: 26px;
    height: 26px;
    display: block;
  }
  .nd-stage-copy {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .nd-stage-title {
    margin: 0;
    font-size: 33px;
    font-weight: 650;
    line-height: 1.1;
    letter-spacing: -0.03em;
    color: #f5f6f8;
    text-wrap: balance;
  }
  .nd-stage-desc {
    margin: 0;
    font-size: 14.5px;
    line-height: 1.5;
    color: #a1a7b3;
    text-wrap: pretty;
  }
  .nd-stage-foot {
    font-size: 12px;
    color: #767d8b;
  }
  #root {
    width: 432px;
    height: 604px;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid #2b2f37;
    box-shadow: 0 20px 54px rgba(0, 0, 0, 0.5);
    background: var(--bg);
  }
  #root .app {
    width: 100%;
    height: 100%;
  }
`;

const SMALL_PROMO_CSS = `
  html, body {
    height: 100%;
    margin: 0;
    background: #101216;
    overflow: hidden;
  }
  body {
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    padding: 18px 22px 0;
    box-sizing: border-box;
    gap: 13px;
  }
  #nd-stage {
    display: flex;
    flex-direction: column;
    gap: 7px;
    font-family: var(--font-ui);
  }
  .nd-stage-brand {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    font-weight: 600;
    color: #a1a7b3;
    letter-spacing: -0.01em;
  }
  .nd-stage-brand img {
    width: 20px;
    height: 20px;
    display: block;
  }
  .nd-stage-title {
    margin: 0;
    font-size: 20.5px;
    font-weight: 650;
    line-height: 1.18;
    letter-spacing: -0.025em;
    color: #f5f6f8;
    max-width: 310px;
  }
  .nd-stage-desc, .nd-stage-foot {
    display: none;
  }
  #root {
    width: 100%;
    flex: 1;
    min-height: 0;
    border-radius: 10px 10px 0 0;
    overflow: hidden;
    border: 1px solid #2b2f37;
    border-bottom: none;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    background: var(--bg);
  }
  #root .app {
    width: 100%;
    height: 360px;
  }
  #root .app-header,
  #root .filter-bar,
  #root .stats-footer {
    display: none !important;
  }
`;

const PANEL_ONLY_CSS = `
  html, body {
    width: ${PANEL_WIDTH}px;
    height: 712px;
    margin: 0;
    padding: 0;
    background: var(--bg);
    overflow: hidden;
  }
  #nd-stage {
    display: none !important;
  }
  #root {
    width: ${PANEL_WIDTH}px;
    height: 712px;
    border-radius: 0;
    border: none;
    box-shadow: none;
    overflow: hidden;
    background: var(--bg);
  }
  #root .app {
    width: 100%;
    height: 100%;
  }
`;

const OG_CARD_CSS = `
  html, body {
    height: 100%;
    margin: 0;
    background: radial-gradient(900px 540px at 14% 22%, rgba(46, 107, 198, 0.16), transparent 62%), #0f1013;
    overflow: hidden;
  }
  body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 428px;
    align-items: center;
    gap: 44px;
    padding: 36px 52px;
    box-sizing: border-box;
  }
  #nd-stage {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 100%;
    max-height: 540px;
    padding: 10px 0;
    box-sizing: border-box;
    font-family: var(--font-ui);
  }
  .nd-stage-brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-size: 16px;
    font-weight: 640;
    letter-spacing: -0.015em;
    color: #eceef1;
  }
  .nd-stage-brand img {
    width: 30px;
    height: 30px;
    display: block;
  }
  .nd-stage-copy {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .nd-stage-title {
    margin: 0;
    font-size: 40px;
    font-weight: 660;
    line-height: 1.07;
    letter-spacing: -0.032em;
    color: #f5f6f8;
    text-wrap: balance;
  }
  .nd-stage-desc {
    margin: 0;
    font-size: 16.5px;
    line-height: 1.48;
    color: #a6abb6;
    max-width: 540px;
    text-wrap: pretty;
  }
  .nd-stage-foot {
    font-family: var(--font-mono);
    font-size: 13px;
    color: #8fb6f0;
    letter-spacing: -0.01em;
  }
  #root {
    width: 428px;
    height: 558px;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid #2a2e37;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
    background: var(--bg);
  }
  #root .app {
    width: 100%;
    height: 100%;
  }
`;

if (!SITE_ONLY) fs.mkdirSync(OUT, { recursive: true });
if (!CWS_ONLY) fs.mkdirSync(SITE_OUT, { recursive: true });
if (!fs.existsSync(path.join(DIST, "manifest.json"))) {
  console.error("dist/ not built. Run `npm run build` first.");
  process.exit(1);
}

function startServer() {
  return spawn("python3", ["-m", "http.server", String(PORT), "--directory", FIXTURES], {
    stdio: "ignore",
  });
}

async function waitForServiceWorker(context, page) {
  const sw = context.serviceWorkers()[0];
  if (sw) return sw;
  return new Promise((resolve) => {
    context.on("serviceworker", (w) => resolve(w));
    const start = Date.now();
    const timer = setInterval(() => {
      const [candidate] = context.serviceWorkers();
      if (candidate) {
        clearInterval(timer);
        resolve(candidate);
      } else if (Date.now() - start > 20000) {
        clearInterval(timer);
        resolve(null);
      }
    }, 250);
    if (page && context.serviceWorkers().length === 0) void page.reload();
  });
}

async function setSearch(page, value) {
  await page.evaluate((v) => {
    const input = document.querySelector(".search-input");
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    ).set;
    setter.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
}

async function mountStage(page, css, { title, desc, foot }) {
  await page.evaluate(
    ({ cssText, heading, description, footer }) => {
      let styleEl = document.getElementById("nd-showcase-style");
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "nd-showcase-style";
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = cssText;

      let stage = document.getElementById("nd-stage");
      if (!stage) {
        stage = document.createElement("aside");
        stage.id = "nd-stage";
        document.body.insertBefore(stage, document.getElementById("root"));
      }
      stage.innerHTML = "";

      const brand = document.createElement("div");
      brand.className = "nd-stage-brand";
      const img = document.createElement("img");
      img.src = "icons/icon.svg";
      img.alt = "";
      const brandText = document.createElement("span");
      brandText.textContent = "Network Decoder";
      brand.append(img, brandText);

      const copy = document.createElement("div");
      copy.className = "nd-stage-copy";
      const h1 = document.createElement("h1");
      h1.className = "nd-stage-title";
      h1.textContent = heading;
      copy.appendChild(h1);

      if (description) {
        const p = document.createElement("p");
        p.className = "nd-stage-desc";
        p.textContent = description;
        copy.appendChild(p);
      }

      stage.append(brand, copy);

      if (footer) {
        const footEl = document.createElement("div");
        footEl.className = "nd-stage-foot";
        footEl.textContent = footer;
        stage.appendChild(footEl);
      }
    },
    { cssText: css, heading: title, description: desc, footer: foot }
  );
}

async function waitForRows(page, min = 1) {
  const start = Date.now();
  while (Date.now() - start < 15000) {
    const count = await page.locator(".request-row").count().catch(() => 0);
    if (count >= min) return count;
    await page.waitForTimeout(250);
  }
  return await page.locator(".request-row").count().catch(() => 0);
}

const server = startServer();

let context;
let temporaryProfile;
try {
  const suppliedProfile = process.env.SCREENSHOT_PROFILE;
  const profileDir = suppliedProfile
    ? path.resolve(suppliedProfile)
    : (temporaryProfile = fs.mkdtempSync(
        path.join(os.tmpdir(), "network-decoder-screenshot-")
      ));
  if (suppliedProfile) fs.mkdirSync(profileDir, { recursive: true });

  const headless = !process.env.HEADED;
  context = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    headless,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
  });

  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.protocol === "chrome-extension:" ||
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]"
    ) {
      return route.continue();
    }
    return route.abort();
  });

  const boot = await context.newPage();
  const sw = await waitForServiceWorker(context, boot);
  if (!sw) {
    throw new Error("Extension service worker never started — extension may not have loaded.");
  }
  const extId = new URL(sw.url()).host;

  const demo = await context.newPage();
  await demo.bringToFront();
  const demoTabId = await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0]?.id;
  });
  await demo.goto(`http://localhost:${PORT}/demo-traffic.html`, {
    waitUntil: "domcontentloaded",
  });
  await demo.waitForTimeout(2600);

  const panel = await context.newPage();
  const panelUrl =
    demoTabId !== undefined
      ? `chrome-extension://${extId}/sidepanel.html?tabId=${demoTabId}`
      : `chrome-extension://${extId}/sidepanel.html`;
  await panel.goto(panelUrl, { waitUntil: "load" });
  await panel.evaluate(() =>
    chrome.runtime.sendMessage({ type: "set-settings", settings: { theme: "dark" } })
  );
  await panel.reload({ waitUntil: "load" });
  await panel.waitForTimeout(400);

  const idleMs = Number(process.env.SMOKE_IDLE_MS || 0);
  if (Number.isFinite(idleMs) && idleMs > 0) {
    await panel.waitForTimeout(idleMs);
  }

  await panel.bringToFront();
  const rows = await waitForRows(panel, 5);
  console.log(`panel ready with ${rows} request rows`);
  await panel.waitForTimeout(600);

  async function captureRetinaPanel(outPath) {
    const cdp = await context.newCDPSession(panel);
    try {
      await panel.setViewportSize({ width: PANEL_WIDTH, height: 712 });
      await pageApplyCss(panel, PANEL_ONLY_CSS);
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: PANEL_WIDTH,
        height: 712,
        deviceScaleFactor: 2,
        mobile: false,
      });
      await panel.waitForTimeout(220);
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width: PANEL_WIDTH, height: 712, scale: 1 },
      });
      fs.writeFileSync(outPath, Buffer.from(data, "base64"));
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
      await cdp.detach().catch(() => {});
      await panel.setViewportSize({ width: 1280, height: 800 });
    }
  }

  async function pageApplyCss(page, cssText) {
    await page.evaluate((css) => {
      let styleEl = document.getElementById("nd-showcase-style");
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = "nd-showcase-style";
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = css;
    }, cssText);
  }

  // 1) Screenshot 1: Live multi-platform stream + GTG detection.
  if (!CWS_ONLY) {
    await captureRetinaPanel(path.join(SITE_OUT, "panel-stream.png"));
  }
  if (!SITE_ONLY) {
    await mountStage(panel, SHOWCASE_CSS, {
      title: "Every marketing request, decoded as you browse.",
      desc: "See GA4, Meta, Google Ads, TikTok, OpenAI Ads, and first-party Google Tag Gateway hits live in your Chrome side panel.",
      foot: "23 platforms supported · Decoded 100% locally in your browser",
    });
    await panel.waitForTimeout(450);
    await panel.screenshot({ path: path.join(OUT, "screenshot-1-main.png") });
  }

  // 2) Screenshot 2: Filtered cross-platform conversion check.
  await setSearch(panel, "214.5");
  if (!CWS_ONLY) {
    await captureRetinaPanel(path.join(SITE_OUT, "panel-search.png"));
  }
  if (!SITE_ONLY) {
    await mountStage(panel, SHOWCASE_CSS, {
      title: "Verify conversions across platforms in one search.",
      desc: "Filter by value, event name, or ID to confirm GA4, Meta, and Google Ads fire matching totals without duplicate pings.",
      foot: "Instant search across event names, pixel IDs, and decoded parameters",
    });
    await panel.waitForTimeout(450);
    await panel.screenshot({ path: path.join(OUT, "screenshot-2-filtered.png") });
  }

  // 3) Screenshot 3: Decoded purchase detail with line-item prices.
  await setSearch(panel, "");
  await panel.waitForTimeout(400);
  const purchaseRow = panel
    .locator(".request-row")
    .filter({ has: panel.locator(".row-sub", { hasText: "GA4" }) })
    .filter({ has: panel.locator(".row-event", { hasText: /^purchase$/i }) });
  if ((await purchaseRow.count()) === 0) {
    throw new Error("No GA4 purchase row found.");
  }
  await purchaseRow.first().click();
  await panel.waitForSelector(".detail");
  await panel.evaluate(() => {
    const body = document.querySelector(".detail-body");
    if (body) body.scrollTop = 0;
  });
  if (!CWS_ONLY) {
    await captureRetinaPanel(path.join(SITE_OUT, "panel-detail.png"));
  }
  if (!SITE_ONLY) {
    await mountStage(panel, SHOWCASE_CSS, {
      title: "Line items, totals, and parameter docs built in.",
      desc: "Inspect transaction totals, product SKUs, quantities, and official parameter definitions without reading raw query strings.",
      foot: "Typed parameters · Ecommerce breakdown · JSON & CSV export",
    });
    await panel.evaluate(() => {
      const body = document.querySelector(".detail-body");
      if (body) body.scrollTop = 0;
    });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: path.join(OUT, "screenshot-3-detail.png") });
  }

  if (!SITE_ONLY) {
    // 4) Large promo tile (920x680): clean two-column overview.
    await panel.setViewportSize({ width: 920, height: 680 });
    await panel.reload({ waitUntil: "load" });
    await waitForRows(panel, 4);
    await mountStage(panel, LARGE_PROMO_CSS, {
      title: "Marketing requests, decoded live.",
      desc: "GA4, Meta, Google Ads, TikTok, OpenAI Ads, and 18+ analytics platforms parsed locally in your Chrome side panel.",
      foot: "No servers · No accounts · Zero telemetry",
    });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: path.join(OUT, "promo-tile-large.png") });

    // 5) Small promo tile (440x280): concise title + live decoded rows.
    await panel.setViewportSize({ width: 440, height: 280 });
    await panel.reload({ waitUntil: "load" });
    await waitForRows(panel, 4);
    await mountStage(panel, SMALL_PROMO_CSS, {
      title: "Decode GA4, Meta & TikTok requests live.",
      desc: "",
      foot: "",
    });
    await panel.evaluate(() => {
      const list = document.querySelector(".request-list");
      if (list) list.scrollTop = 138;
    });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: path.join(OUT, "promo-tile-small.png") });
    console.log(`Saved CWS screenshots to ${OUT}`);
  }

  if (!CWS_ONLY) {
    // 6) Open Graph social card (1200x630) for decoder.spelucin.pro.
    await panel.setViewportSize({ width: 1200, height: 630 });
    await panel.reload({ waitUntil: "load" });
    await waitForRows(panel, 4);
    await mountStage(panel, OG_CARD_CSS, {
      title: "Every marketing request, decoded live.",
      desc: "Inspect GA4, Meta, Google Ads, TikTok, OpenAI Ads, and first-party Google Tag Gateway calls locally in your Chrome side panel.",
      foot: "decoder.spelucin.pro · 23 platforms · 100% local",
    });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: path.join(SITE_OUT, "og-card.png") });
    console.log(`Saved website screenshots to ${SITE_OUT}`);
  }
} catch (err) {
  console.error("Screenshot run failed:", err.message);
  process.exitCode = 1;
} finally {
  if (context) await context.close().catch(() => {});
  server.kill();
  if (temporaryProfile) {
    fs.rmSync(temporaryProfile, { recursive: true, force: true });
  }
}
