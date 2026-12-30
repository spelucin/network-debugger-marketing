// Builds the static website for decoder.spelucin.pro into dist-site/.
//
// Single sources of truth:
//   - manifest.json                                  → version, min Chrome
//   - src/parsers/index.ts + src/core/types.ts       → supported platforms & labels
//   - src/sidepanel/components/PlatformIcon.tsx      → official platform SVG marks
//   - src/shared/watch-urls.ts                       → monitored endpoint & domain counts
//   - docs/privacy-policy.md                         → /privacy/ page prose
//   - public/fonts/*, public/icons/*                 → self-hosted Geist fonts & brand mark
//   - site/screenshots/*                             → 2x Retina panel captures & OG card
//   - site/config.mjs                                → domain, Chrome Web Store URL, author links

import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";
import { SITE_CONFIG } from "../site/config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "dist-site");

async function loadExtensionSources() {
  const result = await esbuild.build({
    stdin: {
      contents: `
        export { PARSERS } from "./src/parsers/index.ts";
        export { PLATFORM_INFO } from "./src/core/types.ts";
        export { GLYPHS } from "./src/sidepanel/components/PlatformIcon.tsx";
        export { WATCH_URLS, watchDomains } from "./src/shared/watch-urls.ts";
      `,
      resolveDir: root,
      sourcefile: "site-entry.ts",
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node22",
    logLevel: "silent",
  });

  const code = result.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
  return import(dataUrl);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugify(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function renderInlineMarkdown(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
    '<a href="$2" rel="noopener">$1</a>'
  );
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return out;
}

function compilePrivacyMarkdown(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let updated = "";
  const sections = [];
  let current = null;
  let paragraph = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    const text = paragraph.join(" ").trim();
    paragraph = [];
    if (!text) return;
    const updatedMatch = text.match(/^\*Last updated:\s*([^*]+)\*$/i);
    if (updatedMatch && !current) {
      updated = updatedMatch[1].trim();
      return;
    }
    if (!current) {
      current = { id: "overview", title: "", paragraphs: [] };
      sections.push(current);
    }
    current.paragraphs.push(renderInlineMarkdown(text));
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }
    if (line.startsWith("# ")) {
      flushParagraph();
      continue;
    }
    if (line.startsWith("## ")) {
      flushParagraph();
      const title = line.slice(3).trim();
      current = { id: slugify(title), title, paragraphs: [] };
      sections.push(current);
      continue;
    }
    paragraph.push(line);
  }
  flushParagraph();

  return { updated, sections };
}

function renderPlatformChip(platformId, label, glyph) {
  return `<li class="platform-item" data-platform-name="${escapeHtml(
    `${label} ${platformId}`.toLowerCase()
  )}">
    <span class="platform-badge" aria-hidden="true">
      <svg viewBox="${escapeHtml(glyph.viewBox)}" aria-hidden="true">${glyph.body}</svg>
    </span>
    <span>${escapeHtml(label)}</span>
  </li>`;
}

function groupPlatforms(parserIds, platformInfo, glyphs) {
  const groups = [
    {
      title: "Google and AI advertising",
      ids: ["ga4", "google_ads", "gtm", "openai_ads", "universal_analytics"],
    },
    {
      title: "Paid social and retail media",
      ids: [
        "meta",
        "tiktok",
        "linkedin",
        "pinterest",
        "reddit",
        "snapchat",
        "twitter",
        "bing",
        "criteo",
      ],
    },
    {
      title: "Product and web analytics",
      ids: ["amplitude", "mixpanel", "heap", "clarity", "hotjar", "matomo"],
    },
    {
      title: "Customer data and marketing automation",
      ids: ["segment", "adobe", "hubspot"],
    },
  ];

  const assigned = new Set(groups.flatMap((g) => g.ids));
  const extras = parserIds.filter((id) => !assigned.has(id));
  if (extras.length > 0) {
    groups[groups.length - 1].ids.push(...extras);
  }

  return groups
    .map((group) => {
      const activeIds = group.ids.filter(
        (id) => parserIds.includes(id) && glyphs[id] && platformInfo[id]
      );
      if (!activeIds.length) return "";
      const items = activeIds
        .map((id) => renderPlatformChip(id, platformInfo[id].label, glyphs[id]))
        .join("\n");
      return `<div class="platform-group" data-platform-group>
        <h3 class="platform-group-title">${escapeHtml(group.title)}</h3>
        <ul class="platform-list">
          ${items}
        </ul>
      </div>`;
    })
    .filter(Boolean)
    .join("\n");
}

function renderHead({ title, description, canonicalPath }) {
  const canonical = `${SITE_CONFIG.siteUrl}${canonicalPath}`;
  const ogImage = `${SITE_CONFIG.siteUrl}/screenshots/og-card.png`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <link rel="icon" type="image/svg+xml" href="/icons/icon.svg">
  <link rel="icon" type="image/png" sizes="32x32" href="/icons/icon-32.png">
  <link rel="apple-touch-icon" href="/icons/icon-128.png">
  <link rel="preload" href="/fonts/GeistVF.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/GeistMonoVF.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/styles.css">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Network Decoder">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${escapeHtml(ogImage)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(ogImage)}">
</head>`;
}

function renderHeader({ current, primaryHref, primaryLabel }) {
  return `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/">
      <img src="/icons/icon.svg" alt="" width="28" height="28">
      <span>Network Decoder</span>
    </a>
    <nav class="site-nav" aria-label="Primary">
      <a href="/#decoder">How it works</a>
      <a href="/#server-side">First-party tags</a>
      <a href="/#platforms">Platforms</a>
      <a href="/privacy/"${current === "privacy" ? ' aria-current="page"' : ""}>Privacy</a>
    </nav>
    <div class="header-cta">
      <a class="btn btn-sm btn-primary" href="${escapeHtml(primaryHref)}">${escapeHtml(
        primaryLabel
      )}</a>
    </div>
  </div>
</header>`;
}

function renderFooter({ version }) {
  return `<footer class="site-footer">
  <div class="wrap footer-inner">
    <div>Network Decoder v${escapeHtml(version)}. Built by <a href="${escapeHtml(
      SITE_CONFIG.author.url
    )}">${escapeHtml(SITE_CONFIG.author.name)}</a>.</div>
    <div class="footer-links">
      <a href="/">Overview</a>
      <a href="/privacy/">Privacy policy</a>
      <a href="${escapeHtml(SITE_CONFIG.githubRepoUrl)}">GitHub</a>
      <a href="${escapeHtml(SITE_CONFIG.issuesUrl)}">Support</a>
      <a href="${escapeHtml(SITE_CONFIG.author.linkedin)}">LinkedIn</a>
    </div>
  </div>
</footer>`;
}

function buildLandingHtml({
  version,
  minChrome,
  platformCount,
  endpointCount,
  domainCount,
  platformGroupsHtml,
  glyphs,
}) {
  const hasStoreUrl = Boolean(SITE_CONFIG.chromeWebStoreUrl);
  const primaryHref = hasStoreUrl ? SITE_CONFIG.chromeWebStoreUrl : "#install";
  const primaryLabel = hasStoreUrl ? "Add to Chrome" : "Install in Chrome";

  const gaGlyph = glyphs.ga4;
  const metaGlyph = glyphs.meta;
  const openaiGlyph = glyphs.openai_ads;

  return `${renderHead({
    title: "Network Decoder: Live GA4, Meta, and ad request inspector for Chrome",
    description: `Inspect and decode GA4, Meta, Google Ads, TikTok, OpenAI Ads, and first-party Google Tag Gateway requests live in your Chrome side panel. ${platformCount} platforms decoded locally.`,
    canonicalPath: "/",
  })}
<body>
${renderHeader({ current: "home", primaryHref, primaryLabel })}

<main id="main">
  <section class="opening">
    <div class="wrap opening-grid">
      <div class="opening-copy">
        <h1 class="opening-title">See the marketing requests your browser sends, decoded live.</h1>
        <p class="opening-lead">Network Decoder opens in your Chrome side panel and turns GA4, Meta, Google Ads, TikTok, and OpenAI Ads traffic into readable events. Captured requests stay in local browser memory and never leave your computer.</p>
        <div class="action-group">
          <a class="btn btn-primary" href="${escapeHtml(primaryHref)}">${escapeHtml(
            primaryLabel
          )}</a>
          <a class="btn btn-secondary" href="${escapeHtml(
            SITE_CONFIG.githubRepoUrl
          )}">View on GitHub</a>
        </div>
        <p class="action-terms">Free for Chrome ${escapeHtml(
          minChrome
        )} and newer. Version ${escapeHtml(version)} (${platformCount} platforms decoded locally).</p>
      </div>
      <figure class="panel-frame">
        <img
          src="/screenshots/panel-stream.png"
          alt="Network Decoder side panel displaying live GA4, Meta, Google Ads, TikTok, Clarity, and Google Tag Gateway events"
          width="456"
          height="712"
          fetchpriority="high"
        >
      </figure>
    </div>
  </section>

  <section class="section" id="decoder">
    <div class="wrap">
      <div class="section-header">
        <h2 class="section-title">Compare a raw beacon with the decoded event</h2>
        <p class="section-desc">Analytics pings pack abbreviated keys, nested item strings, and form-encoded JSON into a single request. Network Decoder parses the wire payload into typed fields and links standard keys to official documentation.</p>
      </div>

      <div class="sample-bar">
        <div class="sample-tabs" role="tablist" aria-label="Sample payloads">
          <button class="sample-tab" type="button" role="tab" aria-selected="true" aria-controls="sample-ga4" id="tab-sample-ga4" data-sample-tab="ga4">
            <span class="platform-badge" aria-hidden="true"><svg viewBox="${escapeHtml(
              gaGlyph.viewBox
            )}">${gaGlyph.body}</svg></span>
            <span>GA4 purchase</span>
          </button>
          <button class="sample-tab" type="button" role="tab" aria-selected="false" aria-controls="sample-meta" id="tab-sample-meta" data-sample-tab="meta" tabindex="-1">
            <span class="platform-badge" aria-hidden="true"><svg viewBox="${escapeHtml(
              metaGlyph.viewBox
            )}">${metaGlyph.body}</svg></span>
            <span>Meta Purchase</span>
          </button>
          <button class="sample-tab" type="button" role="tab" aria-selected="false" aria-controls="sample-openai" id="tab-sample-openai" data-sample-tab="openai" tabindex="-1">
            <span class="platform-badge" aria-hidden="true"><svg viewBox="${escapeHtml(
              openaiGlyph.viewBox
            )}">${openaiGlyph.body}</svg></span>
            <span>OpenAI Ads conversion</span>
          </button>
        </div>
        <span class="sample-label">Sample decoded payload</span>
      </div>

      <div id="sample-ga4" class="compare-pane" role="tabpanel" aria-labelledby="tab-sample-ga4" data-sample-pane="ga4">
        <div class="compare-panes">
          <div class="wire-box">
            <div class="pane-head"><strong>Outgoing wire request</strong><span class="mono">POST /g/collect</span></div>
            <pre class="wire-code">https://region1.google-analytics.com/g/collect?v=2&amp;<mark>tid=G-9XK8MTQ3Q0</mark>&amp;cid=1734567890.1690000000&amp;sid=1690000001&amp;<mark>en=purchase</mark>&amp;cu=USD&amp;<mark>ep.transaction_id=T36-9742</mark>&amp;<mark>epn.value=214.50</mark>&amp;epn.shipping=12.00&amp;epn.tax=0.00

pr1=<mark>idMS-1024~nmMerino%20Beanie~brAtlas~caApparel~pr49.50~qt2</mark>
pr2=idKB-2091~nmDura%20Travel%20Mug~brAtlas~caKitchen~pr29.00~qt1
pr3=idOG-3812~nmFjord%20Wool%20Socks~brNorvik~caApparel~pr18.00~qt4</pre>
          </div>
          <div class="decoded-box">
            <div class="pane-head"><strong>Decoded in side panel</strong><span>Google Analytics 4</span></div>
            <ul class="decoded-rows">
              <li class="decoded-row"><span class="decoded-key">Event Name <span class="decoded-raw-key">en</span></span><span class="decoded-val">purchase</span></li>
              <li class="decoded-row"><span class="decoded-key">Measurement ID <span class="decoded-raw-key">tid</span></span><span class="decoded-val">G-9XK8MTQ3Q0</span></li>
              <li class="decoded-row"><span class="decoded-key">Order Total <span class="decoded-raw-key">epn.value</span></span><span class="decoded-val currency">$214.50 USD</span></li>
              <li class="decoded-row"><span class="decoded-key">Transaction ID <span class="decoded-raw-key">ep.transaction_id</span></span><span class="decoded-val">T36-9742</span></li>
              <li class="decoded-row"><span class="decoded-key">Shipping / Tax <span class="decoded-raw-key">epn.shipping</span></span><span class="decoded-val">$12.00 / $0.00</span></li>
              <li class="decoded-row"><span class="decoded-key">Line Items <span class="decoded-raw-key">pr1..pr3</span></span><span class="decoded-val">3 SKUs (2x Merino Beanie $49.50, 1x Dura Travel Mug $29.00, 4x Fjord Wool Socks $18.00)</span></li>
            </ul>
          </div>
        </div>
      </div>

      <div id="sample-meta" class="compare-pane" role="tabpanel" aria-labelledby="tab-sample-meta" data-sample-pane="meta" hidden>
        <div class="compare-panes">
          <div class="wire-box">
            <div class="pane-head"><strong>Outgoing wire request</strong><span class="mono">GET /tr</span></div>
            <pre class="wire-code">https://www.facebook.com/tr/?<mark>id=769864108293418</mark>&amp;<mark>ev=Purchase</mark>&amp;dl=https%3A%2F%2Fshop.example.com%2Fcheckout%2Fthank-you&amp;<mark>cd%5Bvalue%5D=214.50</mark>&amp;cd%5Bcurrency%5D=USD&amp;<mark>cd%5Border_id%5D=T36-9742</mark>&amp;cd%5Bcontent_type%5D=product&amp;<mark>cd%5Bcontents%5D=%5B%7B%22id%22%3A%22MS-1024%22%2C%22quantity%22%3A2%2C%22item_price%22%3A49.5%7D%5D</mark>&amp;eid=evt_99481</pre>
          </div>
          <div class="decoded-box">
            <div class="pane-head"><strong>Decoded in side panel</strong><span>Meta Pixel</span></div>
            <ul class="decoded-rows">
              <li class="decoded-row"><span class="decoded-key">Event Name <span class="decoded-raw-key">ev</span></span><span class="decoded-val">Purchase</span></li>
              <li class="decoded-row"><span class="decoded-key">Pixel ID <span class="decoded-raw-key">id</span></span><span class="decoded-val">769864108293418</span></li>
              <li class="decoded-row"><span class="decoded-key">Value <span class="decoded-raw-key">cd[value]</span></span><span class="decoded-val currency">$214.50 USD</span></li>
              <li class="decoded-row"><span class="decoded-key">Order ID <span class="decoded-raw-key">cd[order_id]</span></span><span class="decoded-val">T36-9742</span></li>
              <li class="decoded-row"><span class="decoded-key">Deduplication ID <span class="decoded-raw-key">eid</span></span><span class="decoded-val">evt_99481</span></li>
              <li class="decoded-row"><span class="decoded-key">Contents <span class="decoded-raw-key">cd[contents]</span></span><span class="decoded-val">MS-1024 (Qty 2 at $49.50)</span></li>
            </ul>
          </div>
        </div>
      </div>

      <div id="sample-openai" class="compare-pane" role="tabpanel" aria-labelledby="tab-sample-openai" data-sample-pane="openai" hidden>
        <div class="compare-panes">
          <div class="wire-box">
            <div class="pane-head"><strong>Outgoing wire request</strong><span class="mono">POST bzr.openai.com</span></div>
            <pre class="wire-code">POST https://bzr.openai.com/v1/events
Content-Type: application/json

{"pixel_id":<mark>"oai_px_482910"</mark>,"event":<mark>"purchase"</mark>,"event_id":"evt_99481","properties":{<mark>"value":214.5</mark>,"currency":"USD",<mark>"order_id":"T36-9742"</mark>,"items":[{"sku":"MS-1024","qty":2,"price":49.5}]}}</pre>
          </div>
          <div class="decoded-box">
            <div class="pane-head"><strong>Decoded in side panel</strong><span>OpenAI Ads</span></div>
            <ul class="decoded-rows">
              <li class="decoded-row"><span class="decoded-key">Event Name <span class="decoded-raw-key">event</span></span><span class="decoded-val">purchase</span></li>
              <li class="decoded-row"><span class="decoded-key">Pixel ID <span class="decoded-raw-key">pixel_id</span></span><span class="decoded-val">oai_px_482910</span></li>
              <li class="decoded-row"><span class="decoded-key">Value <span class="decoded-raw-key">properties.value</span></span><span class="decoded-val currency">$214.50 USD</span></li>
              <li class="decoded-row"><span class="decoded-key">Order ID <span class="decoded-raw-key">properties.order_id</span></span><span class="decoded-val">T36-9742</span></li>
              <li class="decoded-row"><span class="decoded-key">Event ID <span class="decoded-raw-key">event_id</span></span><span class="decoded-val">evt_99481</span></li>
              <li class="decoded-row"><span class="decoded-key">Items <span class="decoded-raw-key">properties.items</span></span><span class="decoded-val">MS-1024 (Qty 2 at $49.50)</span></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="section" id="views">
    <div class="wrap walkthrough-grid">
      <div>
        <div class="section-header">
          <h2 class="section-title">Walk through a live capture session</h2>
          <p class="section-desc">Replace a shelf of single-vendor pixel helpers with one panel that checks every tag on the page at once.</p>
        </div>
        <div class="view-selector" role="tablist" aria-label="Side panel views">
          <button class="view-choice" type="button" role="tab" aria-selected="true" aria-controls="panel-view-detail" id="tab-view-detail" data-view-tab="detail">
            <span class="view-choice-title">Verify SKUs, quantities, and parameter docs</span>
            <span class="view-choice-desc">Open any event to inspect product line items in a clean table or JSON view, copy measurement IDs, and read inline documentation for standard parameters.</span>
          </button>
          <button class="view-choice" type="button" role="tab" aria-selected="false" aria-controls="panel-view-search" id="tab-view-search" data-view-tab="search" tabindex="-1">
            <span class="view-choice-title">Reconcile conversions across ad networks</span>
            <span class="view-choice-desc">Search an order value like 214.5 or a transaction ID once to confirm GA4, Google Ads, and Meta report matching totals without duplicate pings.</span>
          </button>
          <button class="view-choice" type="button" role="tab" aria-selected="false" aria-controls="panel-view-stream" id="tab-view-stream" data-view-tab="stream" tabindex="-1">
            <span class="view-choice-title">Watch requests arrive in real time</span>
            <span class="view-choice-desc">See GTM containers, SDK loaders, page views, cart actions, and first-party Google Tag Gateway calls in chronological order or grouped by platform.</span>
          </button>
        </div>
      </div>

      <div class="view-stage">
        <figure class="panel-frame" id="panel-view-detail" role="tabpanel" aria-labelledby="tab-view-detail" data-view-pane="detail">
          <img
            src="/screenshots/panel-detail.png"
            alt="GA4 purchase detail screen showing $214.50 USD order total, 3 decoded ecommerce items, and context parameters"
            width="456"
            height="712"
          >
        </figure>
        <figure class="panel-frame" id="panel-view-search" role="tabpanel" aria-labelledby="tab-view-search" data-view-pane="search" hidden>
          <img
            src="/screenshots/panel-search.png"
            alt="Filtered search for 214.5 reconciling 4 conversion requests across GA4, Google Ads, and Meta"
            width="456"
            height="712"
          >
        </figure>
        <figure class="panel-frame" id="panel-view-stream" role="tabpanel" aria-labelledby="tab-view-stream" data-view-pane="stream" hidden>
          <img
            src="/screenshots/panel-stream.png"
            alt="Live chronological stream of 12 decoded marketing requests in Network Decoder"
            width="456"
            height="712"
          >
        </figure>
      </div>
    </div>
  </section>

  <section class="band-contrast" id="server-side">
    <div class="wrap">
      <div class="band-lead">
        <h2 class="band-title">Catches tracking hidden behind first-party domains</h2>
        <p class="band-desc">Modern tag setups often proxy beacons through the site's own domain or a server container. Extensions that only watch third-party vendor hostnames miss those requests. Network Decoder inspects URL paths and payload shapes to surface proxied hits automatically.</p>
      </div>

      <div class="transport-table-wrap">
        <table class="transport-table">
          <thead>
            <tr>
              <th scope="col">Transport</th>
              <th scope="col">What Network Decoder identifies</th>
              <th scope="col">Example browser request</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="transport-name">Google Tag Gateway</td>
              <td>First-party Google tag mounts serving proxied gtag scripts and GA4 collection hits on the site's own origin.</td>
              <td class="transport-example">shop.example.com/metrics/g/collect</td>
            </tr>
            <tr>
              <td class="transport-name">Server-Side GTM</td>
              <td>Custom first-party subdomains and managed sGTM hosts on Stape, TAGGRS, Addingwell, and Google Cloud Run.</td>
              <td class="transport-example">sgtm.example.com/g/collect</td>
            </tr>
            <tr>
              <td class="transport-name">Meta CAPI Gateway</td>
              <td>Browser-visible Conversions API Gateway endpoints and direct Graph API pixel event posts.</td>
              <td class="transport-example">capig.example.com/events</td>
            </tr>
            <tr>
              <td class="transport-name">First-party collectors</td>
              <td>CNAME and reverse-proxy collection endpoints for Adobe Experience Platform, Segment, Amplitude, and Mixpanel.</td>
              <td class="transport-example">edge.example.com/ee/v1/interact</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>

  <section class="section" id="platforms">
    <div class="wrap">
      <div class="platforms-toolbar">
        <div class="section-header">
          <h2 class="section-title">${platformCount} platforms decoded out of the box</h2>
          <p class="section-desc">Generated directly from the extension's active parser registry across ${domainCount} monitored vendor domains and first-party proxy paths.</p>
        </div>
        <div class="platform-search-wrap">
          <label class="platform-search-label" for="platform-filter">Filter platforms</label>
          <input
            class="platform-search"
            id="platform-filter"
            type="search"
            placeholder="Try GA4, OpenAI Ads, Adobe..."
            autocomplete="off"
          >
        </div>
      </div>

      <div class="platform-groups" id="platform-groups">
        ${platformGroupsHtml}
      </div>
      <p class="platform-empty" id="platform-empty" hidden>No match in v${escapeHtml(
        version
      )}. Try "GA4", "OpenAI Ads", or "Segment", or <a href="${escapeHtml(
        SITE_CONFIG.issuesUrl
      )}">request a parser on GitHub</a>.</p>
    </div>
  </section>

  <section class="section" id="workflow">
    <div class="wrap spec-layout">
      <div class="section-header">
        <h2 class="section-title">Built for tag QA and checkout verification</h2>
        <p class="section-desc">Modeled on the controls you already know from Chrome DevTools, tuned specifically for analytics and ad engineering.</p>
      </div>
      <ul class="spec-list">
        <li class="spec-item">
          <h3>Per-tab isolation and Preserve log</h3>
          <p>Each browser tab keeps its own request log. Turn on Preserve log when testing multi-step checkouts, login redirects, or cross-domain payment flows so earlier hits stay on screen.</p>
        </li>
        <li class="spec-item">
          <h3>SDK presence detection before beacons fire</h3>
          <p>Spots loader scripts on page load and lifts GTM container IDs, GA4 measurement IDs, Google Ads conversion IDs, Meta Pixel IDs, and Clarity project IDs even when consent blocks firing.</p>
        </li>
        <li class="spec-item">
          <h3>Sub-millisecond URL classification</h3>
          <p>Watches ${endpointCount} endpoint patterns and skips static page assets up front, classifying candidate URLs in roughly 0.07 ms on average without slowing page navigation.</p>
        </li>
        <li class="spec-item">
          <h3>JSON and CSV session export</h3>
          <p>Copy a single decoded parameter with one click or download the captured session as normalized JSON or a flat CSV table to attach to QA tickets.</p>
        </li>
      </ul>
    </div>
  </section>

  <section class="section" id="privacy-overview">
    <div class="wrap privacy-split">
      <div>
        <div class="section-header">
          <h2 class="section-title">Your browsing stays in local session memory</h2>
          <p class="section-desc">Tracking beacons often carry URLs, order IDs, and page parameters from sites you test. Network Decoder processes every request inside your browser and has no server to send data to.</p>
        </div>
        <a class="btn btn-secondary" href="/privacy/">Read privacy policy</a>
      </div>

      <dl class="fact-sheet">
        <div class="fact-row">
          <dt>External transmission</dt>
          <dd>None. Zero network calls to the developer or third parties.</dd>
        </div>
        <div class="fact-row">
          <dt>Where captures live</dt>
          <dd><code class="mono">chrome.storage.session</code> in local memory (7 MiB safety cap).</dd>
        </div>
        <div class="fact-row">
          <dt>When data clears</dt>
          <dd>On navigation by default, whenever you click Clear, or when Chrome closes.</dd>
        </div>
        <div class="fact-row">
          <dt>Extension telemetry</dt>
          <dd>None. No accounts, analytics scripts, or crash reporters.</dd>
        </div>
      </dl>
    </div>
  </section>

  <section class="section" id="install">
    <div class="wrap">
      <div class="section-header">
        <h2 class="section-title">Install Network Decoder</h2>
        <p class="section-desc">Run the signed Chrome Web Store release or load the open-source build directly from GitHub.</p>
      </div>

      <div class="install-paths">
        <div class="install-box">
          <div>
            <h3>Chrome Web Store</h3>
            <p>${
              hasStoreUrl
                ? `Install Network Decoder v${escapeHtml(
                    version
                  )} with automatic updates for Chrome ${escapeHtml(
                    minChrome
                  )} and Chromium browsers.`
                : `Version ${escapeHtml(
                    version
                  )} is currently in Chrome Web Store review. Once approved, one-click installation will appear here. Today you can load the verified release build from GitHub in under a minute.`
            }</p>
          </div>
          <div>
            ${
              hasStoreUrl
                ? `<a class="btn btn-primary" href="${escapeHtml(
                    SITE_CONFIG.chromeWebStoreUrl
                  )}">Add to Chrome</a>`
                : `<a class="btn btn-primary" href="${escapeHtml(
                    SITE_CONFIG.githubRepoUrl
                  )}">Get release on GitHub</a>`
            }
          </div>
        </div>

        <div class="install-box">
          <div>
            <h3>Load unpacked from source</h3>
            <p>Clone the repository, build <code class="mono">dist/</code> with Node 22+, and load it at <code class="mono">chrome://extensions</code> with Developer mode enabled.</p>
            <pre class="install-steps">git clone ${escapeHtml(
              SITE_CONFIG.githubRepoUrl
            )}.git
cd network-debugger-marketing
npm install &amp;&amp; npm run build</pre>
          </div>
          <div>
            <a class="btn btn-secondary" href="${escapeHtml(
              SITE_CONFIG.issuesUrl
            )}">Report an issue</a>
          </div>
        </div>
      </div>
    </div>
  </section>
</main>

${renderFooter({ version })}

<script>
(() => {
  function wireTabs(tabAttr, paneAttr) {
    const tabs = Array.from(document.querySelectorAll("[" + tabAttr + "]"));
    const panes = Array.from(document.querySelectorAll("[" + paneAttr + "]"));
    if (!tabs.length) return;

    function activate(nextTab, moveFocus) {
      const key = nextTab.getAttribute(tabAttr);
      for (const tab of tabs) {
        const active = tab === nextTab;
        tab.setAttribute("aria-selected", active ? "true" : "false");
        tab.tabIndex = active ? 0 : -1;
      }
      for (const pane of panes) {
        pane.hidden = pane.getAttribute(paneAttr) !== key;
      }
      if (moveFocus) nextTab.focus();
    }

    for (const tab of tabs) {
      tab.addEventListener("click", () => activate(tab, false));
      tab.addEventListener("keydown", (e) => {
        const idx = tabs.indexOf(tab);
        let next = -1;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % tabs.length;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = tabs.length - 1;
        if (next !== -1) {
          e.preventDefault();
          activate(tabs[next], true);
        }
      });
    }
  }

  wireTabs("data-sample-tab", "data-sample-pane");
  wireTabs("data-view-tab", "data-view-pane");

  const filterInput = document.getElementById("platform-filter");
  const groups = Array.from(document.querySelectorAll("[data-platform-group]"));
  const emptyMsg = document.getElementById("platform-empty");
  if (filterInput && groups.length) {
    filterInput.addEventListener("input", () => {
      const q = filterInput.value.trim().toLowerCase();
      let totalVisible = 0;
      for (const group of groups) {
        const items = Array.from(group.querySelectorAll("[data-platform-name]"));
        let groupVisible = 0;
        for (const item of items) {
          const match = !q || item.getAttribute("data-platform-name").includes(q);
          item.hidden = !match;
          if (match) groupVisible++;
        }
        group.hidden = groupVisible === 0;
        totalVisible += groupVisible;
      }
      if (emptyMsg) emptyMsg.hidden = totalVisible > 0;
    });
  }
})();
</script>
</body>
</html>
`;
}

function buildPrivacyHtml({ version, privacyMarkdown }) {
  const hasStoreUrl = Boolean(SITE_CONFIG.chromeWebStoreUrl);
  const primaryHref = hasStoreUrl ? SITE_CONFIG.chromeWebStoreUrl : "/#install";
  const primaryLabel = hasStoreUrl ? "Add to Chrome" : "Install in Chrome";

  const { updated, sections } = compilePrivacyMarkdown(privacyMarkdown);

  const sectionsHtml = sections
    .map((sec) => {
      const heading = sec.title
        ? `<h2 id="${escapeHtml(sec.id)}">${escapeHtml(sec.title)}</h2>`
        : "";
      const body = sec.paragraphs.map((p) => `<p>${p}</p>`).join("\n");
      return `<section aria-labelledby="${escapeHtml(sec.id)}">
        ${heading}
        ${body}
      </section>`;
    })
    .join("\n");

  return `${renderHead({
    title: "Privacy policy | Network Decoder",
    description:
      "Privacy policy for the Network Decoder Chrome extension. Captured marketing and analytics requests are decoded locally in browser session storage and never transmitted externally.",
    canonicalPath: "/privacy/",
  })}
<body>
${renderHeader({ current: "privacy", primaryHref, primaryLabel })}

<main id="main" class="prose-page">
  <div class="wrap prose-layout">
    <article class="prose">
      <h1>Privacy policy</h1>
      ${
        updated
          ? `<p class="prose-updated">Last updated: <time datetime="${escapeHtml(
              updated
            )}">${escapeHtml(updated)}</time></p>`
          : ""
      }
      ${sectionsHtml}
    </article>

    <aside class="prose-aside" aria-label="Privacy summary">
      <dl class="fact-sheet">
        <div class="fact-row">
          <dt>Data sent off-device</dt>
          <dd>None</dd>
        </div>
        <div class="fact-row">
          <dt>Storage location</dt>
          <dd><code class="mono">chrome.storage.session</code></dd>
        </div>
        <div class="fact-row">
          <dt>Sold or used for ads</dt>
          <dd>Never</dd>
        </div>
        <div class="fact-row">
          <dt>Telemetry or accounts</dt>
          <dd>None</dd>
        </div>
        <div class="fact-row">
          <dt>Contact</dt>
          <dd><a href="${escapeHtml(SITE_CONFIG.issuesUrl)}">GitHub Issues</a></dd>
        </div>
      </dl>
    </aside>
  </div>
</main>

${renderFooter({ version })}
</body>
</html>
`;
}

async function main() {
  const manifest = JSON.parse(
    readFileSync(resolve(root, "manifest.json"), "utf8")
  );
  const privacyMarkdown = readFileSync(
    resolve(root, "docs", "privacy-policy.md"),
    "utf8"
  );

  const { PARSERS, PLATFORM_INFO, GLYPHS, WATCH_URLS, watchDomains } =
    await loadExtensionSources();

  const parserPlatformIds = [
    ...new Set(PARSERS.map((p) => p.platform).filter((id) => id !== "unknown")),
  ];

  const platformGroupsHtml = groupPlatforms(
    parserPlatformIds,
    PLATFORM_INFO,
    GLYPHS
  );

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(resolve(outDir, "privacy"), { recursive: true });

  // Copy shared assets from single sources of truth.
  cpSync(resolve(root, "site", "styles.css"), resolve(outDir, "styles.css"));
  cpSync(resolve(root, "public", "fonts"), resolve(outDir, "fonts"), {
    recursive: true,
  });
  cpSync(resolve(root, "public", "icons"), resolve(outDir, "icons"), {
    recursive: true,
  });
  if (existsSync(resolve(root, "site", "screenshots"))) {
    cpSync(
      resolve(root, "site", "screenshots"),
      resolve(outDir, "screenshots"),
      { recursive: true }
    );
  }

  const landingHtml = buildLandingHtml({
    version: manifest.version,
    minChrome: manifest.minimum_chrome_version || "116",
    platformCount: parserPlatformIds.length,
    endpointCount: WATCH_URLS.length,
    domainCount: watchDomains().length,
    platformGroupsHtml,
    glyphs: GLYPHS,
  });

  const privacyHtml = buildPrivacyHtml({
    version: manifest.version,
    privacyMarkdown,
  });

  writeFileSync(resolve(outDir, "index.html"), landingHtml);
  writeFileSync(resolve(outDir, "privacy", "index.html"), privacyHtml);
  writeFileSync(resolve(outDir, "CNAME"), `${SITE_CONFIG.domain}\n`);
  writeFileSync(resolve(outDir, ".nojekyll"), "");
  writeFileSync(
    resolve(outDir, "robots.txt"),
    `User-agent: *\nAllow: /\nSitemap: ${SITE_CONFIG.siteUrl}/sitemap.xml\n`
  );
  writeFileSync(
    resolve(outDir, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE_CONFIG.siteUrl}/</loc></url>
  <url><loc>${SITE_CONFIG.siteUrl}/privacy/</loc></url>
</urlset>
`
  );

  console.log(
    `✓ site built (${parserPlatformIds.length} platforms, v${manifest.version}) → ${outDir}`
  );
}

await main();
