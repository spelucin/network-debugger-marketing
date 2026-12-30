# Chrome Web Store listing

Ready-to-paste copy for the Web Store developer dashboard. Update lengths
and details if the extension changes after a release.

## Store basics

- **Name:** Network Decoder
- **Summary / short description** (max 132 chars):
  See the marketing requests your browser sends to GA4, Meta, TikTok and more — decoded live in your sidebar.
- **Detailed description** (HTML allowed):

  See exactly what your browser tells advertising and analytics platforms — decoded live in your side panel.

  Network Decoder intercepts the marketing beacons your browser fires on every page: page views, purchases, sign-ups and more, decoded into human-readable events. No DevTools archaeology.

  - Live capture — tracking calls shown as you browse, including page-load pixel configs, SDK loader scripts, and first-party Google Tag Gateway endpoints
  - Decoded events — raw query params and request bodies parsed into typed parameters across 22 platforms
  - Parameter docs inline — known parameters linked to the official platform docs; unknown ones flagged as custom
  - Ecommerce breakdown — line items, unit prices, quantities, shipping, transaction ids, value and currency pulled out of purchase-style events
  - Recording scopes — transient capture-only by default; opt-in to record the current tab or every tab, with a retention limit
  - Export — copy decoded parameters or download captured sessions as JSON or CSV

  Supported platforms: GA4 (including Google Tag Gateway), Google Ads, Google Tag Manager, OpenAI Ads (ChatGPT Ads), Meta, TikTok, Microsoft Clarity, Amplitude, Mixpanel, Matomo, LinkedIn, Reddit, Pinterest, Bing, Twitter/X, Snapchat, Adobe (AppMeasurement & Web SDK), Segment, Tealium, Heap, Criteo, HubSpot, Hotjar, and Universal Analytics.

  Matching request details are decoded locally and kept in temporary browser-session storage. Network Decoder does not send captured data to the developer or third parties. No backend, accounts, or telemetry.

- **Category:** Developer Tools
- **Pricing / distribution:** Free

## Single-purpose statement

This extension lets developers and marketers inspect analytics and advertising
requests made by websites in their browser. It handles matching request URLs,
methods, query parameters, and available request bodies locally to decode and
display those requests. The extension does not transmit captured data to the
developer or third parties, sell it, or use it for advertising.

## Listing assets checklist

- [x] Screenshot #1 (1280×800) — live multi-platform stream with GA4, Google Tag Gateway (`GTG`), Meta, Google Ads, and TikTok
- [x] Screenshot #2 (1280×800) — cross-platform conversion verification with reconciled search count
- [x] Screenshot #3 (1280×800) — GA4 purchase detail view with typed parameters, inline docs, and decoded line-item prices & quantities
- [x] Small promo tile (440×280) & large promo tile (920×680)
- [ ] Point `decoder.spelucin.pro` DNS `CNAME` (`decoder` → `spelucin.github.io`), set GitHub Pages source to **GitHub Actions**, and verify `https://decoder.spelucin.pro/privacy/` loads publicly
- [ ] Add `https://decoder.spelucin.pro/privacy/` and complete the Dashboard Privacy practices declarations
- [ ] Complete Store listing, homepage URL (`https://decoder.spelucin.pro`), support URL, distribution, and permission justifications

The three screenshots and small promo tile are already present in
`release/screenshots/` at the listed dimensions. Chrome Web Store no longer
offers the large promo tile upload field.

## Chrome Web Store Dashboard notes

- **Single purpose:** Inspect and decode supported analytics and advertising requests made by websites the user visits.
- **Data handled:** Web browsing activity in the form of matching request URLs, methods, query parameters, timestamps, and available request bodies. The content script checks URLs locally while capture is paused too; paused requests are not added to the capture session. Captured data is processed locally for the inspection feature and is not transmitted to the developer or third parties.
- **Host access:** The extension watches the supported tracking hosts listed in `manifest.json`. Its content script runs on HTTP and HTTPS pages because tracking endpoints can be called from any site, including first-party collection endpoints; page-side checks only report matching traffic.
- **Permission rationale:** `webRequest` observes matching requests; `storage` holds settings and the current browser-session capture; `sidePanel` displays decoded events. The content script is limited to HTTP and HTTPS pages because a tracker may send requests from any site. `storage.session` has a fixed 10 MiB quota, so the app applies a 7 MiB safety budget; `unlimitedStorage` does not raise the session-area quota. `alarms` was removed along with periodic service-worker keepalive calls.
- **Limited Use:** Captured data is used only to provide request inspection and decoding, is not used for advertising or sold, and is not shared with people or third parties.
- **Official / Homepage URL:** `https://decoder.spelucin.pro`
- **Privacy Policy URL:** `https://decoder.spelucin.pro/privacy/`
- **Support URL:** `https://github.com/spelucin/network-debugger-marketing/issues`

Before submission, confirm these statements against the Dashboard's exact
privacy field labels and the behavior of the release package.
