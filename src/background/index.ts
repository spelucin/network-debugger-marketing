import {
  normalizeRequest,
  type WebRequestLike,
} from "../core/normalize";
import {
  DEFAULT_SETTINGS,
  PLATFORM_INFO,
  type CaptureSettings,
  type DecodedEvent,
  type GtmOriginInfo,
  type MarketingRequest,
  type Parameter,
} from "../core/types";
import { makeParam, resolveParser } from "../parsers";
import { CaptureObserver } from "./capture-stats";
import { STATIC_ASSET_RE } from "../shared/detection/url-patterns";
import {
  detectGoogleTagGatewayUrl,
  toGatewayInfo,
} from "../shared/detection/google-tag-gateway";
import {
  detectServerSideUrl,
  toServerSideInfo,
} from "../shared/detection/server-side";
import { detectGtmFromRequestPayload } from "../shared/detection/gtm-origin";
import {
  detectConsentFromRequest,
  mergePageConsent,
} from "../shared/detection/consent-mode";
import { identifySdkScript } from "../shared/detection/script-loads";
import { classifyBeacon, looksTracked } from "../shared/trackers";
import { WATCH_URLS } from "../shared/watch-urls";
import type {
  BackgroundResponse,
  MainWorldGtmInitiator,
  MainWorldPageConsent,
  MainWorldRequestPayload,
  MainWorldResource,
  PanelToBackgroundMessage,
} from "../shared/messages";
import { STORAGE_KEYS } from "../shared/messages";
import {
  clearStorage,
  createFlusher,
  loadRequests,
  loadSettings,
  saveRequests,
  saveSettings,
} from "../storage/store";

// Only page/document/style navigations are irrelevant to tracking beacons.
const CAPTURE_TYPES = new Set([
  "xmlhttprequest",
  "beacon",
  "ping",
  "image",
  "script",
  "object",
  "other",
]);

let requests: MarketingRequest[] = [];
let settings: CaptureSettings = DEFAULT_SETTINGS;
let activeTabId: number | undefined = undefined;
// Passive classification state (per-tab platform presence + throughput).
// Re-created on global clear; per-tab drops go through forgetTab().
let captureObserver = new CaptureObserver();

const flushRequests = createFlusher(saveRequests, 250);
// Keep session storage well below Chrome's fixed 10 MiB storage.session quota.
// unlimitedStorage does not change the session-area quota.
const MAX_SESSION_REQUEST_BYTES = 7 * 1024 * 1024;
let retainedRequestBytes = 0;

function estimateRequestStorageBytes(request: MarketingRequest): number {
  try {
    // JSON characters are counted as UTF-16 code units, with headroom for the
    // in-memory object representation and storage keys.
    return JSON.stringify(request).length * 2 + 256;
  } catch {
    return MAX_SESSION_REQUEST_BYTES + 1;
  }
}

function measureRetainedRequests(): number {
  return requests.reduce(
    (total, request) => total + estimateRequestStorageBytes(request),
    0
  );
}

// Trailing-edge debounce that always writes the LATEST requested count. A
// page-load burst schedules many updates within 400ms; coalescing keeps one
// timer but lets the fire-time value win, so the badge converges to the true
// total instead of freezing on the first (smallest) count of the burst.
let badgeTimer: ReturnType<typeof setTimeout> | undefined;
let pendingBadgeCount: number | undefined;
function scheduleBadge(count: number) {
  pendingBadgeCount = count;
  if (badgeTimer !== undefined) return;
  badgeTimer = setTimeout(() => {
    badgeTimer = undefined;
    const value = pendingBadgeCount;
    pendingBadgeCount = undefined;
    if (value === undefined) return;
    const text = value > 0 ? String(value) : "";
    void chrome.action.setBadgeText({ text }).catch(() => undefined);
    void chrome.action.setBadgeBackgroundColor({ color: "#2e6bc6" }).catch(() => undefined);
  }, 400);
}

function trimRequests() {
  const limit = Math.max(100, settings.retainLimit || 5000);
  let changed = false;
  while (
    requests.length > limit ||
    retainedRequestBytes > MAX_SESSION_REQUEST_BYTES
  ) {
    const removed = requests.shift();
    if (!removed) break;
    retainedRequestBytes = Math.max(
      0,
      retainedRequestBytes - estimateRequestStorageBytes(removed)
    );
    changed = true;
  }
  return changed;
}

/** The requests for the currently active tab (strictly per-tab, like Chrome DevTools Network). */
function visibleRequests(): MarketingRequest[] {
  if (activeTabId === undefined) return requests;
  return requests.filter((r) => r.tabId === activeTabId);
}

/** Drop every request captured for a single tab. */
function clearTabRequests(tabId: number) {
  requests = requests.filter((r) => r.tabId !== tabId);
  retainedRequestBytes = measureRetainedRequests();
  captureObserver.forgetTab(tabId);
  tabPageConsent.delete(tabId);
  for (const key of pendingGtmInitiators.keys()) {
    if (key.startsWith(`${tabId}|`)) pendingGtmInitiators.delete(key);
  }
  flushRequests.push(requests);
  void flushRequests.flushNow().catch((error) => {
    console.error("[Network Decoder] request persistence failed:", error);
  });
  scheduleBadge(visibleRequests().length);
}

async function persistActiveTab(tabId: number | undefined) {
  activeTabId = tabId;
  try {
    await chrome.storage.session.set({ [STORAGE_KEYS.activeTab]: tabId });
  } catch {
    // storage.session may be unavailable in very old Chrome; the snapshot
    // response still carries the active tab id.
  }
  scheduleBadge(visibleRequests().length);
}

async function refreshActiveTab() {
  try {
    const win = await chrome.windows.getLastFocused();
    if (!win || win.id === chrome.windows.WINDOW_ID_NONE) return;
    const tabs = await chrome.tabs.query({ active: true, windowId: win.id });
    const tab = tabs.find((t) => t.active);
    await persistActiveTab(tab?.id);
  } catch {
    // Best-effort; the panel falls back to showing all requests if unknown.
  }
}

// Dedup window for requests observed by both capture paths (webRequest and
// page-level hooks fire for the same call within milliseconds).
const recentCaptures = new Map<string, { at: number; requestId: string }>();
const DEDUP_TTL_MS = 2000;

// Short-lived per-tab GTM initiator hints posted by DOM src hooks (<img src>,
// <script src>) before or shortly after webRequest / PerformanceObserver fires.
const pendingGtmInitiators = new Map<
  string,
  { at: number; gtm: MainWorldGtmInitiator }
>();
const INITIATOR_TTL_MS = 5000;

// Per-tab active in-page Consent Mode signals (`gtag`, `uetq`, `clarity`).
const tabPageConsent = new Map<number, MainWorldPageConsent>();

type EnrichedWebRequestDetails = chrome.webRequest.WebRequestBodyDetails & {
  __ndGtm?: MainWorldGtmInitiator;
  __ndPageConsent?: MainWorldPageConsent;
};

function captureKey(tabId: number, method: string, url: string): string {
  return `${tabId}|${method.toUpperCase()}|${url}`;
}

function initiatorKey(tabId: number, url: string): string {
  return `${tabId}|${url}`;
}

function markCaptured(key: string, requestId: string) {
  const now = Date.now();
  recentCaptures.set(key, { at: now, requestId });
  if (recentCaptures.size > 1000) {
    for (const [k, entry] of recentCaptures) {
      if (now - entry.at > DEDUP_TTL_MS) recentCaptures.delete(k);
    }
  }
}

function getRecentCaptureId(key: string): string | undefined {
  const entry = recentCaptures.get(key);
  if (!entry || Date.now() - entry.at >= DEDUP_TTL_MS) return undefined;
  return entry.requestId;
}

function storePendingInitiator(
  tabId: number,
  url: string,
  gtm: MainWorldGtmInitiator
) {
  const now = Date.now();
  pendingGtmInitiators.set(initiatorKey(tabId, url), { at: now, gtm });
  if (pendingGtmInitiators.size > 500) {
    for (const [k, entry] of pendingGtmInitiators) {
      if (now - entry.at > INITIATOR_TTL_MS) pendingGtmInitiators.delete(k);
    }
  }
}

function peekPendingInitiator(
  tabId: number,
  url: string
): MainWorldGtmInitiator | undefined {
  const entry = pendingGtmInitiators.get(initiatorKey(tabId, url));
  if (!entry) return undefined;
  if (Date.now() - entry.at > INITIATOR_TTL_MS) {
    pendingGtmInitiators.delete(initiatorKey(tabId, url));
    return undefined;
  }
  return entry.gtm;
}

function mergeTabPageConsent(
  tabId: number,
  incoming: MainWorldPageConsent | undefined
): MainWorldPageConsent | undefined {
  if (tabId < 0) return incoming;
  if (!incoming) return tabPageConsent.get(tabId);
  const current = tabPageConsent.get(tabId) ?? {};
  const next: MainWorldPageConsent = {
    ...(current.google || incoming.google
      ? { google: { ...current.google, ...incoming.google } }
      : {}),
    ...(current.clarity || incoming.clarity
      ? { clarity: { ...current.clarity, ...incoming.clarity } }
      : {}),
    ...(current.bing || incoming.bing
      ? { bing: { ...current.bing, ...incoming.bing } }
      : {}),
  };
  tabPageConsent.set(tabId, next);
  return next;
}

function isOwnGtmContainerRequest(marketing: MarketingRequest): boolean {
  return (
    marketing.platform === "gtm" &&
    marketing.eventName !== "Tag Load" &&
    marketing.eventName !== "Destination Load"
  );
}

function applyGtmBackfill(
  tabId: number,
  gtm: GtmOriginInfo | undefined
): GtmOriginInfo | undefined {
  if (!gtm) return undefined;
  if (gtm.containerId || tabId < 0) return gtm;
  const singleId = captureObserver.singleGtmContainerId(tabId);
  return singleId ? { ...gtm, containerId: singleId } : gtm;
}

/**
 * When webRequest beats a main-world message by a few milliseconds, enrich
 * the already-stored MarketingRequest in place instead of losing call-stack
 * GTM attribution or in-page Consent Mode signals.
 */
function enrichExistingRequest(
  target: MarketingRequest | undefined,
  tabId: number,
  mwGtm?: MainWorldGtmInitiator,
  pageConsent?: MainWorldPageConsent
) {
  if (!target) return;
  let mutated = false;
  const prevBytes = estimateRequestStorageBytes(target);

  if (mwGtm && !isOwnGtmContainerRequest(target)) {
    const candidate = applyGtmBackfill(tabId, {
      method: mwGtm.method,
      ...(mwGtm.containerId ? { containerId: mwGtm.containerId } : {}),
    });
    if (
      candidate &&
      (!target.gtm ||
        target.gtm.method === "parameter" ||
        (!target.gtm.containerId && candidate.containerId))
    ) {
      const mergedGtm: GtmOriginInfo = {
        method: candidate.method,
        ...(candidate.containerId
          ? { containerId: candidate.containerId }
          : target.gtm?.containerId
            ? { containerId: target.gtm.containerId }
            : {}),
      };
      target.gtm = mergedGtm;
      if (target.decoded) target.decoded.gtm = mergedGtm;
      mutated = true;
    }
  }

  if (pageConsent) {
    const updatedConsent = mergePageConsent(
      target.platform,
      target.eventName,
      target.consent,
      pageConsent
    );
    if (
      updatedConsent &&
      JSON.stringify(updatedConsent) !== JSON.stringify(target.consent)
    ) {
      target.consent = updatedConsent;
      if (target.decoded) target.decoded.consent = updatedConsent;
      mutated = true;
    }
  }

  if (mutated) {
    const nextBytes = estimateRequestStorageBytes(target);
    retainedRequestBytes = Math.max(0, retainedRequestBytes - prevBytes + nextBytes);
    flushRequests.push(requests);
  }
}

function findRecentRequestByUrl(
  tabId: number,
  url: string
): MarketingRequest | undefined {
  const cutoff = Date.now() - INITIATOR_TTL_MS;
  for (let i = requests.length - 1; i >= 0; i -= 1) {
    const r = requests[i]!;
    if (r.timestamp < cutoff) break;
    if (r.tabId === tabId && r.url === url) return r;
  }
  return undefined;
}

/** Ingest a tracking call reported by the page-level main-world hooks. */
function ingestMainWorld(
  payload: MainWorldRequestPayload,
  sender: chrome.runtime.MessageSender | undefined
) {
  const tabId = sender?.tab?.id ?? -1;
  const effectivePageConsent = mergeTabPageConsent(tabId, payload.pageConsent);
  if (payload.gtm && tabId >= 0) {
    storePendingInitiator(tabId, payload.url, payload.gtm);
  }

  const key = captureKey(tabId, payload.method, payload.url);
  const existingId = getRecentCaptureId(key);
  if (existingId !== undefined) {
    if (payload.gtm || effectivePageConsent) {
      const existing = requests.find((r) => r.id === existingId);
      enrichExistingRequest(existing, tabId, payload.gtm, effectivePageConsent);
    }
    return;
  }

  const bytes =
    payload.bodyText !== undefined
      ? new TextEncoder().encode(payload.bodyText)
      : undefined;
  const details = {
    requestId: `mw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    tabId,
    url: payload.url,
    method: payload.method || "GET",
    type: "xmlhttprequest",
    ...(bytes ? { requestBody: { raw: [{ bytes: bytes.buffer }] } } : {}),
    ...(payload.gtm ? { __ndGtm: payload.gtm } : {}),
    ...(effectivePageConsent ? { __ndPageConsent: effectivePageConsent } : {}),
  } as EnrichedWebRequestDetails;

  // Same cold-start buffering as the webRequest path.
  if (!ready) {
    pendingRequests.push(details);
    return;
  }
  if (!settings.captureEnabled) return;
  processRequest(details);
}

function processRequest(details: EnrichedWebRequestDetails) {
  if (!CAPTURE_TYPES.has(details.type ?? "other")) return;

  // Both capture paths (webRequest and page-level hooks) observe the same
  // calls; the first one to record wins and duplicates are dropped for a
  // short window (while still allowing late main-world metadata enrichment).
  const dedupKey = captureKey(
    details.tabId,
    details.method ?? "GET",
    details.url
  );
  const existingId = getRecentCaptureId(dedupKey);
  if (existingId !== undefined) {
    if (details.__ndGtm || details.__ndPageConsent) {
      const existing = requests.find((r) => r.id === existingId);
      enrichExistingRequest(
        existing,
        details.tabId,
        details.__ndGtm,
        details.__ndPageConsent
      );
    }
    return;
  }

  try {
    const raw = normalizeRequest(details as WebRequestLike);
    markCaptured(dedupKey, raw.id);
    const parser = resolveParser(raw);
    const gtg = detectGoogleTagGatewayUrl(details.url);
    const gateway = gtg ? toGatewayInfo(gtg) : undefined;
    const ssHit = detectServerSideUrl(details.url, raw.bodyText);
    const detectedServerSide = ssHit ? toServerSideInfo(ssHit) : undefined;
    if (gateway && details.tabId >= 0) {
      captureObserver.noteGateway(details.tabId, gateway);
    }
    let marketing: MarketingRequest;

    if (parser) {
      const decoded = parser.parse(raw);
      // Record GTM container ID immediately on arrival so downstream hits in the
      // same page-load burst can backfill the container ID before onCompleted fires.
      if (
        decoded.platform === "gtm" &&
        details.tabId >= 0 &&
        typeof decoded.meta.projectId === "string" &&
        /^GTM-/i.test(decoded.meta.projectId)
      ) {
        captureObserver.noteScriptId(
          details.tabId,
          "gtm",
          decoded.meta.projectId.toUpperCase()
        );
      }
      const effectiveGateway = decoded.gateway ?? gateway;
      const effectiveServerSide = decoded.serverSide ?? detectedServerSide;
      if (effectiveServerSide && details.tabId >= 0) {
        captureObserver.noteServerSide(details.tabId, effectiveServerSide);
        // Ensure body-detected 1P proxies also appear in per-tab platform stats.
        captureObserver.observe(details.tabId, details.url, decoded.platform, 0);
      }
      marketing = {
        ...raw,
        platform: decoded.platform,
        eventName: decoded.eventName,
        decoded,
        ...(effectiveGateway ? { gateway: effectiveGateway } : {}),
        ...(effectiveServerSide ? { serverSide: effectiveServerSide } : {}),
        unknown: false,
      };
    } else {
      if (detectedServerSide && details.tabId >= 0) {
        captureObserver.noteServerSide(details.tabId, detectedServerSide);
      }
      const sdk = identifySdkScript(details.url, details.type);
      const beaconPlatform = sdk?.platform ?? classifyBeacon(details.url, raw.bodyText);
      if (sdk) {
        if (
          sdk.platform === "gtm" &&
          details.tabId >= 0 &&
          sdk.scriptId &&
          /^GTM-/i.test(sdk.scriptId)
        ) {
          captureObserver.noteScriptId(
            details.tabId,
            "gtm",
            sdk.scriptId.toUpperCase()
          );
        }
        const contextParameters: Parameter[] = [];
        for (const [key, rawVal] of Object.entries(raw.queryParams)) {
          const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
          for (const val of vals) {
            contextParameters.push(makeParam(sdk.platform, key, val, "context"));
          }
        }
        const decoded: DecodedEvent = {
          platform: sdk.platform,
          eventName: "SDK Load",
          standardParameters: [],
          customParameters: [],
          contextParameters,
          ...(gateway ? { gateway } : {}),
          ...(detectedServerSide ? { serverSide: detectedServerSide } : {}),
          meta: {
            ...(sdk.scriptId ? { projectId: sdk.scriptId } : {}),
            protocol: sdk.label,
          },
        };
        marketing = {
          ...raw,
          platform: sdk.platform,
          eventName: "SDK Load",
          decoded,
          ...(gateway ? { gateway } : {}),
          ...(detectedServerSide ? { serverSide: detectedServerSide } : {}),
          unknown: false,
        };
      } else if (beaconPlatform && beaconPlatform !== "unknown") {
        const contextParameters: Parameter[] = [];
        for (const [key, rawVal] of Object.entries(raw.queryParams)) {
          const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
          for (const val of vals) {
            contextParameters.push(makeParam(beaconPlatform, key, val, "context"));
          }
        }
        const fallbackEvent = fallbackEndpointEventName(details.url);
        const decoded: DecodedEvent = {
          platform: beaconPlatform,
          eventName: fallbackEvent,
          standardParameters: [],
          customParameters: [],
          contextParameters,
          ...(gateway ? { gateway } : {}),
          ...(detectedServerSide ? { serverSide: detectedServerSide } : {}),
          meta: {
            protocol: PLATFORM_INFO[beaconPlatform].label,
          },
        };
        marketing = {
          ...raw,
          platform: beaconPlatform,
          eventName: fallbackEvent,
          decoded,
          ...(gateway ? { gateway } : {}),
          ...(detectedServerSide ? { serverSide: detectedServerSide } : {}),
          unknown: false,
        };
      } else {
        marketing = {
          ...raw,
          platform: "unknown",
          ...(gateway ? { gateway } : {}),
          ...(detectedServerSide ? { serverSide: detectedServerSide } : {}),
          unknown: true,
        };
      }
    }

    // Attach GTM origin metadata (excluding GTM's own container loads).
    if (!isOwnGtmContainerRequest(marketing)) {
      const mwGtm =
        details.__ndGtm ??
        (details.tabId >= 0
          ? peekPendingInitiator(details.tabId, details.url)
          : undefined);
      const rawGtm: GtmOriginInfo | undefined = mwGtm
        ? {
            method: mwGtm.method,
            ...(mwGtm.containerId ? { containerId: mwGtm.containerId } : {}),
          }
        : detectGtmFromRequestPayload(details.url, raw.queryParams, raw.bodyText);
      const effectiveGtm = applyGtmBackfill(details.tabId, rawGtm);
      if (effectiveGtm) {
        marketing.gtm = effectiveGtm;
        if (marketing.decoded) marketing.decoded.gtm = effectiveGtm;
      }
    }

    // Attach Consent Mode / privacy framework signals (strictly vendor-scoped).
    const activePageConsent =
      details.__ndPageConsent ??
      (details.tabId >= 0 ? tabPageConsent.get(details.tabId) : undefined);
    const networkConsent = detectConsentFromRequest(
      marketing.platform,
      details.url,
      raw.queryParams,
      raw.bodyText,
      marketing.eventName
    );
    const effectiveConsent = mergePageConsent(
      marketing.platform,
      marketing.eventName,
      networkConsent,
      activePageConsent
    );
    if (effectiveConsent) {
      marketing.consent = effectiveConsent;
      if (marketing.decoded) marketing.decoded.consent = effectiveConsent;
    }

    requests.push(marketing);
    retainedRequestBytes += estimateRequestStorageBytes(marketing);
    trimRequests();
    flushRequests.push(requests);
    scheduleBadge(visibleRequests().length);
  } catch {
    // Defensive: a failing parse must never affect page requests.
  }
}

/**
 * Turn a page-side resource load into a captured request. Scripts and images
 * (SDK loaders, pixel configs, noscript pixel images) are the loads webRequest
 * is blind to; everything else — fetch/xhr/beacon — already arrives through the
 * call-time main-world hooks and the webRequest plane, so a router for those
 * would just duplicate them. Same cold-start buffering and dedup as the other
 * capture paths: the first observer to see a call wins.
 */
function fallbackEndpointEventName(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.pathname.endsWith(".js")) return "SDK Load";
    const seg = u.pathname.split("/").filter(Boolean).pop();
    return seg || "Request";
  } catch {
    return "Request";
  }
}

function resourceTypeToWebRequestType(
  type: string | undefined
): "script" | "image" | undefined {
  switch (type) {
    case "script":
      return "script";
    case "img":
      return "image";
    default:
      return undefined; // fetch/xhr/beacon/css/navigation handled elsewhere
  }
}

function captureResource(
  tabId: number,
  url: string,
  resourceType: string | undefined,
  gtm?: MainWorldGtmInitiator
) {
  if (!settings.captureEnabled) return;
  const type = resourceTypeToWebRequestType(resourceType);
  if (type === undefined) return;
  // Ad hosts serve creatives too — a banner <img> is not a signal. Static
  // assets are never tagging requests (mirrors the observation plane).
  if (STATIC_ASSET_RE.test(url)) return;
  if (!looksTracked(url)) return;
  if (gtm && tabId >= 0) storePendingInitiator(tabId, url, gtm);

  const details = {
    requestId: `rs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    tabId,
    url,
    method: "GET",
    type,
    ...(gtm ? { __ndGtm: gtm } : {}),
  } as EnrichedWebRequestDetails;

  if (!ready) {
    pendingRequests.push(details);
    return;
  }
  processRequest(details);
}

function onBeforeRequest(details: chrome.webRequest.WebRequestBodyDetails) {
  // The install-time self-test beacon only proves delivery; never store it.
  if (details.url.includes(SELF_TEST_MARKER)) {
    sawSelfTest = true;
    return;
  }
  // The worker boots with default settings until init() hydrates the stored
  // ones. Buffer everything that arrives during that window and reprocess it
  // once ready, so a short burst of tracking at page load is never dropped.
  if (!ready) {
    pendingRequests.push(details);
    return;
  }
  if (!settings.captureEnabled) return;
  processRequest(details);
}

function registerWebRequest() {
  try {
    chrome.webRequest.onBeforeRequest.addListener(
      onBeforeRequest,
      { urls: [...WATCH_URLS] },
      // onBeforeRequest only supports "blocking" and "requestBody".
      // Request headers are not available on this event without the
      // onBeforeSendHeaders listener, so we don't request them.
      ["requestBody"]
    );
    console.info("[Network Decoder] webRequest observer registered");
  } catch (error) {
    // Never let a failed listener registration kill the worker: messaging and
    // init must still run so the panel can show stored requests.
    console.error("[Network Decoder] webRequest registration failed:", error);
  }
  registerObservationPlane();
}

// --- Observation plane -------------------------------------------------------
//
// Distinct from capture: every completed request is URL-classified (no bodies)
// to build the per-tab "what's on this page" picture and throughput metrics.
// It deliberately ignores the capture dedup window — a repeated beacon is
// still a real request — and it pauses with captureEnabled so paused state
// stays fully quiet. Loader scripts additionally yield platform IDs
// (GTM-…, G-…, AW-…) that beacons alone may never reveal.

let observationPlaneRegistered = false;

function registerObservationPlane() {
  if (observationPlaneRegistered) return;
  observationPlaneRegistered = true;
  try {
    chrome.webRequest.onCompleted.addListener(
      onCompletedRequest,
      { urls: [...WATCH_URLS] }
    );
  } catch (error) {
    // Stats are additive; losing them must not affect capture or messaging.
    console.error("[Network Decoder] observation plane registration failed:", error);
  }
}

function onCompletedRequest(details: chrome.webRequest.WebResponseCacheDetails) {
  if (!settings.captureEnabled) return;
  const tabId = details.tabId;
  if (tabId < 0) return; // prerender / service-worker traffic has no tab
  // Ad hosts serve creatives too — an image banner from doubleclick.net is
  // not a signal that Ads tagging is on the page.
  if (STATIC_ASSET_RE.test(details.url)) return;

  // Pre-hydration: settings may still flip captureEnabled, so park the event
  // and classify it once init() settles.
  if (!ready) {
    if (pendingObservations.length < PENDING_OBSERVATION_CAP) {
      pendingObservations.push({
        tabId,
        url: details.url,
        resourceType: details.type,
      });
    }
    return;
  }
  recordObservation(tabId, details.url, details.type);
}

function recordObservation(
  tabId: number,
  url: string,
  resourceType?: string
): void {
  const startedAt = performance.now();
  const platform = classifyBeacon(url);
  const classifyMs = performance.now() - startedAt;
  captureObserver.observe(tabId, url, platform, classifyMs);

  const gtg = detectGoogleTagGatewayUrl(url);
  if (gtg) {
    captureObserver.noteGateway(tabId, toGatewayInfo(gtg));
  }

  const ss = detectServerSideUrl(url);
  if (ss) {
    captureObserver.noteServerSide(tabId, toServerSideInfo(ss));
  }

  const sdk = identifySdkScript(url, resourceType);
  if (sdk) {
    // Loader-only presence still counts — a page can load gtag/fbevents
    // without ever firing an event we can decode.
    captureObserver.noteScriptId(tabId, sdk.platform, sdk.scriptId);
  }
}

function drainPendingObservations(): void {
  while (pendingObservations.length > 0) {
    const obs = pendingObservations.shift();
    if (!obs) break;
    if (!settings.captureEnabled) continue;
    recordObservation(obs.tabId, obs.url, obs.resourceType);
  }
}

// Page-side PerformanceObserver feed: the webRequest plane is blind for
// ordinary sites (Chromium requires host access to both the request URL and
// its initiator), so the content script reports tracker-relevant resource
// loads instead. Resources arrive pre-filtered by the page script and carry
// their initiator type, so script/img loads (SDK, pixel config, noscript
// pixels) are ALSO captured as requests here — that's what makes page-load
// traffic show up in the list with the panel (and even the extension) closed.
function ingestMainWorldResources(
  resources: MainWorldResource[],
  sender: chrome.runtime.MessageSender | undefined
) {
  const tabId = sender?.tab?.id;
  if (tabId === undefined || tabId < 0) return;
  for (const resource of resources.slice(0, 500)) {
    const url = resource.url;
    if (typeof url !== "string" || url.length === 0) continue;
    const type = typeof resource.type === "string" ? resource.type : undefined;
    if (resource.gtm) {
      storePendingInitiator(tabId, url, resource.gtm);
      const existing = findRecentRequestByUrl(tabId, url);
      if (existing) enrichExistingRequest(existing, tabId, resource.gtm);
    }
    if (!ready) {
      if (pendingObservations.length < PENDING_OBSERVATION_CAP) {
        pendingObservations.push({ tabId, url, resourceType: type });
      }
      // Cold start: park the capture too, so a page loaded while the worker is
      // still hydrating still gets its script/img requests after init().
      captureResource(tabId, url, type, resource.gtm);
      continue;
    }
    recordObservation(tabId, url, type);
    captureResource(tabId, url, type, resource.gtm);
  }
}

async function handleMessage(
  message: PanelToBackgroundMessage,
  sender?: chrome.runtime.MessageSender
): Promise<BackgroundResponse> {
  switch (message.type) {
    case "get-snapshot":
      if (!ready) await whenReady;
      // Re-sync the badge whenever the panel (re)opens: the worker may have
      // been suspended since the last capture, and the stored list must be
      // reflected immediately.
      scheduleBadge(visibleRequests().length);
      return { ok: true, snapshot: { requests, settings }, activeTabId };
    case "get-capture-stats":
      if (!ready) await whenReady;
      return {
        ok: true,
        stats: captureObserver.snapshot(message.tabId ?? activeTabId),
      };
    case "mainworld-request":
      ingestMainWorld(message.payload, sender);
      return { ok: true, requests };
    case "mainworld-resources":
      if (settings.captureEnabled) ingestMainWorldResources(message.resources, sender);
      return { ok: true, requests };
    case "mainworld-initiator": {
      const tabId = sender?.tab?.id ?? -1;
      if (settings.captureEnabled && tabId >= 0 && message.url) {
        storePendingInitiator(tabId, message.url, message.gtm);
        const existing = findRecentRequestByUrl(tabId, message.url);
        if (existing) enrichExistingRequest(existing, tabId, message.gtm);
      }
      return { ok: true, requests };
    }
    case "mainworld-consent": {
      const tabId = sender?.tab?.id ?? -1;
      if (settings.captureEnabled && tabId >= 0) {
        mergeTabPageConsent(tabId, message.pageConsent);
      }
      return { ok: true, requests };
    }
    case "clear-capture":
      requests = [];
      retainedRequestBytes = 0;
      captureObserver = new CaptureObserver();
      recentCaptures.clear();
      pendingGtmInitiators.clear();
      tabPageConsent.clear();
      await flushRequests.clearAndRun(clearStorage);
      scheduleBadge(visibleRequests().length);
      return { ok: true, requests };
    case "clear-tab":
      clearTabRequests(message.tabId);
      return { ok: true, requests };
    case "set-capture-enabled": {
      settings = { ...settings, captureEnabled: message.enabled };
      await saveSettings(settings);
      scheduleBadge(visibleRequests().length);
      return { ok: true, settings };
    }
    case "set-preserve-log": {
      settings = {
        ...settings,
        preserveLog: message.preserveLog,
      };
      await saveSettings(settings);
      scheduleBadge(visibleRequests().length);
      return { ok: true, settings };
    }
    case "set-settings": {
      settings = { ...settings, ...message.settings };
      await saveSettings(settings);
      if (message.settings.retainLimit !== undefined && trimRequests()) {
        flushRequests.push(requests);
        void flushRequests.flushNow().catch((error) => {
          console.error("[Network Decoder] request persistence failed:", error);
        });
      }
      scheduleBadge(visibleRequests().length);
      return { ok: true, settings };
    }
  }
}

function registerMessaging() {
  chrome.runtime.onMessage.addListener(
    (message: PanelToBackgroundMessage, sender, sendResponse) => {
      handleMessage(message, sender)
        .then(sendResponse)
        .catch((error) => {
          sendResponse({ ok: false, error: String(error) });
        });
      return true; // async response
    }
  );
}

let ready = false;
let resolveReady: (() => void) | undefined;
const whenReady = new Promise<void>((resolve) => {
  resolveReady = resolve;
});
// Web requests that arrived while the worker was still hydrating state are
// buffered and reprocessed once init() completes, so a short burst of tracking
// at page load is never dropped before settings are loaded.
const pendingRequests: EnrichedWebRequestDetails[] = [];
// Navigations that fired while the worker was still hydrating state are
// replayed once init() completes so a tab reload never leaves stale data.
const pendingNavClears = new Set<number>();
// Observation-plane twin of pendingRequests: SDK loader scripts fire at the
// very start of a navigation, which is exactly when hydration is still in
// flight. Without this buffer, "what's on this page" misses page-load traffic.
interface PendingObservation {
  tabId: number;
  url: string;
  resourceType?: string;
}
const PENDING_OBSERVATION_CAP = 500;
const pendingObservations: PendingObservation[] = [];

// Install-time self-test: proves webRequest delivery works in this browser
// profile. A silently dead observer is the #1 way capture fails with no
// visible error (adblockers, withheld site access, stale extension loads).
const SELF_TEST_MARKER = "ND-SELFTEST";
const SELF_TEST_URL = `https://www.googletagmanager.com/gtc.js?id=${SELF_TEST_MARKER}`;
let sawSelfTest = false;

function runSelfTest() {
  sawSelfTest = false;
  setTimeout(() => {
    void fetch(SELF_TEST_URL, { mode: "no-cors" }).catch(() => undefined);
    setTimeout(() => {
      if (sawSelfTest) {
        console.info(
          "[Network Decoder] self-test passed: webRequest delivery confirmed"
        );
        return;
      }
      console.error(
        "[Network Decoder] webRequest events are NOT being delivered " +
          "(adblocker, Site access, or browser limitation). Capture will " +
          "still work through the in-page hooks."
      );
      void chrome.action.setBadgeText({ text: "!" }).catch(() => undefined);
      void chrome.action
        .setBadgeBackgroundColor({ color: "#dc2626" })
        .catch(() => undefined);
    }, 5000);
  }, 2000);
}

async function init() {
  try {
    const [storedSettings, storedRequests] = await Promise.all([
      loadSettings(),
      loadRequests(),
    ]);
    settings = storedSettings;
    requests = storedRequests;
    retainedRequestBytes = measureRetainedRequests();
    if (trimRequests()) flushRequests.push(requests);
  } catch (error) {
    // Hydration must never brick capture: fall back to defaults so the
    // worker keeps serving snapshots and processing requests.
    console.error("[Network Decoder] hydration failed; using defaults:", error);
  }
  await refreshActiveTab();
  scheduleBadge(visibleRequests().length);
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // sidePanel API may be unavailable in very old Chrome; degrade gracefully
  }
  ready = true;
  resolveReady?.();
  // Replay queued navigations before queued requests: a navigation logically
  // precedes that page's tracking burst, so clearing first keeps the burst.
  if (settings.captureEnabled && !settings.preserveLog) {
    for (const tabId of pendingNavClears) clearTabRequests(tabId);
  }
  pendingNavClears.clear();
  const buffered = pendingRequests.splice(0);
  for (const details of buffered) {
    if (settings.captureEnabled) processRequest(details);
  }
  drainPendingObservations();
}

/** Clear a tab's capture history when it starts a new page load (unless Preserve log is on). */
function handleNavigation(tabId: number) {
  if (!ready) {
    pendingNavClears.add(tabId);
    return;
  }
  if (!settings.captureEnabled) return;
  if (settings.preserveLog) return;
  clearTabRequests(tabId);
}

// Register listeners synchronously so the worker is ready for events, then
// hydrate state asynchronously.
try {
  const manifest = chrome.runtime.getManifest();
  console.info(
    `[Network Decoder] boot v${manifest.version} — permissions: ${
      manifest.permissions?.join(", ") ?? "none"
    }`
  );
} catch {
  // Diagnostics must never break the worker.
}
registerWebRequest();
registerMessaging();
void init();

chrome.tabs.onActivated.addListener((info) => {
  // Like Chrome DevTools Network, each tab maintains its own independent log;
  // switching tabs never clears either tab's captured requests.
  void persistActiveTab(info.tabId);
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") handleNavigation(tabId);
});
chrome.tabs.onRemoved?.addListener((tabId) => {
  clearTabRequests(tabId);
});
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) void refreshActiveTab();
});

chrome.runtime.onInstalled.addListener(() => {
  void init();
  runSelfTest();
});
chrome.runtime.onStartup.addListener(() => void init());
