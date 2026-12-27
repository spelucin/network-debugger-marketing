// Generates Chrome Web Store listing screenshots (1280x800) and promo tiles
// (440x280, 920x680) for the Network Decoder extension using Playwright.
//
// Usage:  node scripts/screenshots.mjs
// Env:    HEADED=1, SCREENSHOT_OUT, SCREENSHOT_PROFILE, SMOKE_IDLE_MS
//
// It launches a persistent Chromium with the built extension (dist/), drives a
// synthetic demo page that fires realistic marketing beacons, opens the side
// panel as a tab at the store size, and screenshots the real UI with a framed
// backdrop. Requires `dist/` (run `npm run build` first) and a Playwright
// Chromium download (`npx playwright install chromium`). The demo page is
// served from scripts/fixtures over http://localhost so content scripts run.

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
const OUT = path.resolve(process.env.SCREENSHOT_OUT || path.join(ROOT, "release", "screenshots"));
const PORT = 8091;

const PANEL_WIDTH = 400;
const BACKDROP_CSS = `
  radial-gradient(980px 460px at 78% 8%, rgba(111, 159, 232, 0.20), transparent 60%),
  radial-gradient(760px 520px at 18% 96%, rgba(46, 107, 198, 0.18), transparent 58%),
  linear-gradient(155deg, #141824 0%, #0d1018 48%, #0a0c12 100%)`;

// Side-panel-on-the-right framing: the app column sits at its real panel width
// with a neutral backdrop where the page would be.
const LIST_FRAME = `
  html, body, #root { height: 100%; }
  body {
    margin: 0; display: flex; align-items: stretch; overflow: hidden;
    background: #0a0c12;
  }
  #root { position: relative; z-index: 1; flex: 1; }
  #root .app {
    width: ${PANEL_WIDTH}px; min-width: ${PANEL_WIDTH}px;
    margin-left: auto; border-left: 1px solid rgba(111, 159, 232, 0.30);
    box-shadow: -24px 0 60px rgba(0, 0, 0, 0.45);
  }
  body::before {
    content: ""; position: fixed; inset: 0; z-index: 0;
    background: ${BACKDROP_CSS};
  }
`;

// Centered panel framing for the wide, short promo tiles.
const PROMO_FRAME = `
  html, body, #root { height: 100%; }
  body { margin: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  #root { width: 100%; position: relative; z-index: 1; }
  #root .app {
    width: ${PANEL_WIDTH}px; min-width: ${PANEL_WIDTH}px; margin: 0 auto;
    box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
    border-left: 1px solid rgba(111, 159, 232, 0.30);
    border-right: 1px solid rgba(111, 159, 232, 0.30);
  }
  body::before {
    content: ""; position: fixed; inset: 0; z-index: 0;
    background: ${BACKDROP_CSS};
  }
`;

fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(path.join(DIST, "manifest.json"))) {
  console.error("dist/ not built. Run `npm run build` first.");
  process.exit(1);
}

function startServer() {
  const child = spawn("python3", ["-m", "http.server", String(PORT), "--directory", FIXTURES], {
    stdio: "ignore",
  });
  return child;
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
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);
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
  // The demo uses fake tracker ids. Keep its synthetic beacons from reaching
  // real analytics vendors while preserving the page-side capture hooks.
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

  // 1) Resolve the extension id from the background service worker (it starts
  //    on extension load, so a plain page is enough to observe it).
  const boot = await context.newPage();
  const sw = await waitForServiceWorker(context, boot);
  if (!sw) {
    throw new Error("Extension service worker never started — extension may not have loaded.");
  }
  const extId = new URL(sw.url()).host;

  // 2) Open the side panel page as a tab and enable full capture + dark theme
  //    BEFORE any other tab becomes active. The worker's onActivated handler
  //    clears a tab's captured history whenever the active tab changes unless
  //    recordAllTabs is already on, so the demo tab must never activate while
  //    capture scope is still tab-only.
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: "load" });
  await panel.evaluate(() =>
    chrome.runtime.sendMessage({ type: "set-record-scope", thisTab: false, allTabs: true })
  );
  await panel.evaluate(() =>
    chrome.runtime.sendMessage({ type: "set-settings", settings: { theme: "dark" } })
  );
  await panel.reload({ waitUntil: "load" });
  await panel.waitForTimeout(400);

  const idleMs = Number(process.env.SMOKE_IDLE_MS || 0);
  if (Number.isFinite(idleMs) && idleMs > 0) {
    console.log(`waiting ${idleMs}ms for the service worker to go idle`);
    await panel.waitForTimeout(idleMs);
    const activeExtensionWorkers = context
      .serviceWorkers()
      .filter((worker) => new URL(worker.url()).host === extId);
    if (activeExtensionWorkers.length > 0) {
      console.warn(
        "Playwright still exposes the extension worker; this run cannot confirm idle suspension."
      );
    } else {
      console.log("extension service worker is idle; triggering page-load capture");
    }
  }

  // 3) Now open the demo page: recordAllTabs is on, so its activations and
  //    navigation never clear capture. The beacons wake/warm the worker and
  //    are recorded against the demo tab.
  const demo = await context.newPage();
  await demo.goto(`http://localhost:${PORT}/demo-traffic.html`, { waitUntil: "domcontentloaded" });
  await demo.waitForTimeout(2600);

  // 4) Bring the panel back to the front (its activation is a no-op for
  //    capture now that recordAllTabs is on) and wait for the captured rows.
  await panel.bringToFront();
  const rows = await waitForRows(panel, 4);
  console.log(`panel ready with ${rows} request rows`);
  await panel.waitForTimeout(700);

  // 5) Listing screenshot: full grouped list.
  await panel.addStyleTag({ content: LIST_FRAME });
  await panel.waitForTimeout(400);
  await panel.screenshot({ path: path.join(OUT, "screenshot-1-main.png") });

  // 6) Listing screenshot: active search filter.
  await setSearch(panel, "purchase");
  await panel.waitForTimeout(500);
  await panel.screenshot({ path: path.join(OUT, "screenshot-2-filtered.png") });

  // 7) Detail screenshot: GA4 purchase with ecommerce items decoded.
  await setSearch(panel, "");
  await panel.waitForTimeout(500);
  const purchaseRow = panel
    .locator(".request-row")
    .filter({ has: panel.locator(".row-sub", { hasText: "GA4" }) })
    .filter({ has: panel.locator(".row-event", { hasText: /purchase/i }) });
  const purchaseRowCount = await purchaseRow.count();
  console.log(`matching purchase rows: ${purchaseRowCount}`);
  if (purchaseRowCount === 0) {
    const rowTexts = await panel.locator(".request-row").allTextContents();
    console.log("available rows:", rowTexts);
    throw new Error("No GA4 purchase row found.");
  }
  await purchaseRow.first().click();
  await panel.waitForSelector(".detail");
  await panel.waitForTimeout(700);
  await panel.screenshot({ path: path.join(OUT, "screenshot-3-detail.png") });

  // 8) Promo tiles: centered panel on the same backdrop.
  const promoDefinitions = [
    { name: "promo-tile-small.png", width: 440, height: 280 },
    { name: "promo-tile-large.png", width: 920, height: 680 },
  ];
  for (const promo of promoDefinitions) {
    await panel.setViewportSize({ width: promo.width, height: promo.height });
    await panel.addStyleTag({ content: PROMO_FRAME });
    await panel.reload({ waitUntil: "load" });
    await waitForRows(panel, 1);
    await panel.waitForTimeout(600);
    await panel.screenshot({ path: path.join(OUT, promo.name) });
  }

  console.log(`Saved screenshots to ${OUT}`);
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
