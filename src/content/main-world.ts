// Runs in the page's MAIN world (declared in manifest content_scripts with
// "world": "MAIN"). Patches fetch / XHR / sendBeacon so tracking calls are
// observed at the source — this works even when the browser never dispatches
// webRequest events to the extension (adblockers, Edge tracking prevention,
// Brave shields, or Chromium webRequest wakeup bugs). A PerformanceObserver
// additionally reports SDK script/pixel loads for the detection chips,
// because Chromium only delivers webRequest sub-resource events when host
// permissions cover both the request URL and its initiator.
//
// Also performs non-invasive GTM call-stack attribution (including tracking
// child SDKs injected by a GTM container) and reads in-page Consent Mode
// commands (Google dataLayer consent, Microsoft UET consent, Clarity consentv2).
//
// The page context has no chrome.* APIs, so observations are posted to the
// isolated-world relay via window.postMessage.
import { classifyBeacon, looksTracked } from "../shared/trackers";
import { identifySdkScript } from "../shared/detection/script-loads";
import { mayNeedBodyInspection } from "../shared/detection/server-side";
import {
  detectGtmFromCallStack,
  matchGtmContainerScriptUrl,
  normalizeScriptLookupKey,
} from "../shared/detection/gtm-origin";
import { bodyToString } from "../shared/body-text";
import type {
  MainWorldConsentSignal,
  MainWorldGtmInitiator,
  MainWorldPageConsent,
  MainWorldResource,
} from "../shared/messages";

(() => {
  const TOKEN = "nd-mainworld";
  const w = window as typeof window & {
    __ndMainWorldInstalled?: boolean;
    dataLayer?: unknown[];
    uetq?: unknown[];
    clarity?: ((...args: unknown[]) => unknown) & {
      q?: unknown[];
      __ndWrapped?: boolean;
    };
  };
  if (w.__ndMainWorldInstalled) return;
  w.__ndMainWorldInstalled = true;

  // Bounded maps for GTM-loaded child SDKs and DOM-initiated resource URLs.
  const MAX_GTM_SCRIPTS = 128;
  const MAX_RECENT_INITIATORS = 256;
  const gtmLoadedScripts = new Map<string, string>();
  const recentInitiators = new Map<string, MainWorldGtmInitiator>();

  function rememberGtmScript(scriptUrl: string, containerId: string | undefined) {
    const key = normalizeScriptLookupKey(scriptUrl);
    if (!key) return;
    if (!gtmLoadedScripts.has(key) && gtmLoadedScripts.size >= MAX_GTM_SCRIPTS) {
      const oldest = gtmLoadedScripts.keys().next().value;
      if (oldest !== undefined) gtmLoadedScripts.delete(oldest);
    }
    gtmLoadedScripts.set(key, containerId ?? "");
  }

  function rememberInitiator(url: string, gtm: MainWorldGtmInitiator) {
    if (!recentInitiators.has(url) && recentInitiators.size >= MAX_RECENT_INITIATORS) {
      const oldest = recentInitiators.keys().next().value;
      if (oldest !== undefined) recentInitiators.delete(oldest);
    }
    recentInitiators.set(url, gtm);
  }

  function resolveUrl(raw: string): string {
    try {
      return new URL(raw, window.location.href).href;
    } catch {
      return raw;
    }
  }

  // --- Passive in-page Consent Mode scanner ---
  // Reads `dataLayer`, `uetq`, and `clarity` consent commands without mutating
  // any host array or arguments object.
  const GOOGLE_CONSENT_KEYS = [
    "ad_storage",
    "analytics_storage",
    "ad_user_data",
    "ad_personalization",
    "functionality_storage",
    "personalization_storage",
    "security_storage",
  ];
  let googleConsent: Record<string, MainWorldConsentSignal> | undefined;
  let bingConsent: Record<string, MainWorldConsentSignal> | undefined;
  let clarityConsent: Record<string, MainWorldConsentSignal> | undefined;
  let dataLayerCursor = 0;
  let uetqCursor = 0;
  let clarityQueueCursor = 0;
  let lastPostedConsentJson = "";

  function asIndexedTuple(entry: unknown): unknown[] | undefined {
    if (Array.isArray(entry)) return entry;
    if (
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as { length?: unknown }).length === "number"
    ) {
      const len = (entry as { length: number }).length;
      if (len >= 2 && len <= 8) {
        const out: unknown[] = [];
        for (let i = 0; i < len; i += 1) {
          out.push((entry as Record<number, unknown>)[i]);
        }
        return out;
      }
    }
    return undefined;
  }

  function normalizeGrantDeny(val: unknown): "granted" | "denied" | undefined {
    if (typeof val === "boolean") return val ? "granted" : "denied";
    if (typeof val !== "string") return undefined;
    const lower = val.trim().toLowerCase();
    if (lower === "granted") return "granted";
    if (lower === "denied") return "denied";
    return undefined;
  }

  function ingestClarityCommand(cmd: unknown, arg: unknown): boolean {
    if (cmd === "consent" && (typeof arg === "boolean" || arg === undefined)) {
      const status: "granted" | "denied" = arg === false ? "denied" : "granted";
      clarityConsent = {
        ad_storage: { status, origin: "updated" },
        analytics_storage: { status, origin: "updated" },
      };
      return true;
    }
    if (cmd === "consentv2" && typeof arg === "object" && arg !== null) {
      const obj = arg as Record<string, unknown>;
      const ad = normalizeGrantDeny(obj.ad_Storage ?? obj.ad_storage);
      const an = normalizeGrantDeny(obj.analytics_Storage ?? obj.analytics_storage);
      if (ad || an) {
        clarityConsent = {
          ...clarityConsent,
          ...(ad ? { ad_storage: { status: ad, origin: "updated" } } : {}),
          ...(an ? { analytics_storage: { status: an, origin: "updated" } } : {}),
        };
        return true;
      }
    }
    return false;
  }

  function ensureClarityWrapped() {
    try {
      const fn = w.clarity;
      if (typeof fn !== "function" || fn.__ndWrapped) return;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        try {
          if (ingestClarityCommand(args[0], args[1])) {
            postConsentUpdateIfChanged();
          }
        } catch {
          // Ignore.
        }
        return fn.apply(this, args);
      } as typeof fn;
      // Preserve queued `.q` or custom properties attached to window.clarity
      if (fn.q) wrapped.q = fn.q;
      wrapped.__ndWrapped = true;
      w.clarity = wrapped;
    } catch {
      // Ignore if window.clarity is non-writable.
    }
  }

  function buildPageConsentSnapshot(): MainWorldPageConsent | undefined {
    if (!googleConsent && !clarityConsent && !bingConsent) return undefined;
    return {
      ...(googleConsent ? { google: { ...googleConsent } } : {}),
      ...(clarityConsent ? { clarity: { ...clarityConsent } } : {}),
      ...(bingConsent ? { bing: { ...bingConsent } } : {}),
    };
  }

  function postConsentUpdateIfChanged() {
    const snap = buildPageConsentSnapshot();
    if (!snap) return;
    try {
      const serialized = JSON.stringify(snap);
      if (serialized === lastPostedConsentJson) return;
      lastPostedConsentJson = serialized;
      window.postMessage({ source: TOKEN, kind: "consent", pageConsent: snap }, "*");
    } catch {
      // Ignore.
    }
  }

  function scanPageConsent(): MainWorldPageConsent | undefined {
    try {
      const dl = w.dataLayer;
      if (Array.isArray(dl)) {
        if (dl.length < dataLayerCursor) dataLayerCursor = 0;
        const cap = Math.min(dl.length, dataLayerCursor + 300);
        for (let i = dataLayerCursor; i < cap; i += 1) {
          const tuple = asIndexedTuple(dl[i]);
          if (!tuple || tuple[0] !== "consent") continue;
          const action = tuple[1];
          const payload = tuple[2];
          if (
            (action === "default" || action === "update") &&
            typeof payload === "object" &&
            payload !== null
          ) {
            const origin: "default" | "updated" =
              action === "default" ? "default" : "updated";
            const obj = payload as Record<string, unknown>;
            for (const key of GOOGLE_CONSENT_KEYS) {
              const st = normalizeGrantDeny(obj[key]);
              if (st) {
                googleConsent ??= {};
                googleConsent[key] = { status: st, origin };
              }
            }
          }
        }
        dataLayerCursor = cap;
      }

      const uet = w.uetq;
      if (Array.isArray(uet)) {
        if (uet.length < uetqCursor) uetqCursor = 0;
        const cap = Math.min(uet.length, uetqCursor + 200);
        for (let i = uetqCursor; i < cap; i += 1) {
          const tuple = asIndexedTuple(uet[i]);
          if (!tuple || tuple[0] !== "consent") continue;
          const action = tuple[1];
          const payload = tuple[2];
          if (
            (action === "default" || action === "update") &&
            typeof payload === "object" &&
            payload !== null
          ) {
            const st = normalizeGrantDeny(
              (payload as Record<string, unknown>).ad_storage
            );
            if (st) {
              bingConsent = {
                ad_storage: {
                  status: st,
                  origin: action === "default" ? "default" : "updated",
                },
              };
            }
          }
        }
        uetqCursor = cap;
      }

      const cq = w.clarity?.q;
      if (Array.isArray(cq)) {
        if (cq.length < clarityQueueCursor) clarityQueueCursor = 0;
        const cap = Math.min(cq.length, clarityQueueCursor + 100);
        for (let i = clarityQueueCursor; i < cap; i += 1) {
          const tuple = asIndexedTuple(cq[i]);
          if (tuple) ingestClarityCommand(tuple[0], tuple[1]);
        }
        clarityQueueCursor = cap;
      }
      ensureClarityWrapped();
      postConsentUpdateIfChanged();
    } catch {
      // Never break host page execution.
    }
    return buildPageConsentSnapshot();
  }

  function postInitiator(url: string, gtm: MainWorldGtmInitiator) {
    try {
      window.postMessage({ source: TOKEN, kind: "initiator", url, gtm }, "*");
    } catch {
      // Ignore.
    }
  }

  function observeScriptUrlAssignment(rawSrc: string) {
    if (!rawSrc) return;
    const url = resolveUrl(rawSrc);
    if (!url.startsWith("http://") && !url.startsWith("https://")) return;
    // GTM's own container loader is the root, not a child script.
    if (matchGtmContainerScriptUrl(url).isGtm) return;

    const gtm = detectGtmFromCallStack(new Error().stack, gtmLoadedScripts);
    if (!gtm) return;
    rememberGtmScript(url, gtm.containerId);
    rememberInitiator(url, gtm);
    if (looksTracked(url)) {
      postInitiator(url, gtm);
    }
  }

  function observeImageUrlAssignment(rawSrc: string) {
    if (!rawSrc) return;
    const url = resolveUrl(rawSrc);
    if (!looksTracked(url)) return;
    const gtm = detectGtmFromCallStack(new Error().stack, gtmLoadedScripts);
    if (!gtm) return;
    rememberInitiator(url, gtm);
    postInitiator(url, gtm);
  }

  // --- DOM script & image src observers (for pixels and GTM-injected SDKs) ---
  try {
    const scriptSrcDesc = Object.getOwnPropertyDescriptor(
      HTMLScriptElement.prototype,
      "src"
    );
    if (scriptSrcDesc?.set) {
      const origSet = scriptSrcDesc.set;
      Object.defineProperty(HTMLScriptElement.prototype, "src", {
        ...scriptSrcDesc,
        set(this: HTMLScriptElement, value: string) {
          try {
            observeScriptUrlAssignment(String(value));
          } catch {
            // Ignore.
          }
          return origSet.call(this, value);
        },
      });
    }
  } catch {
    // Ignore.
  }

  try {
    const imgSrcDesc = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      "src"
    );
    if (imgSrcDesc?.set) {
      const origSet = imgSrcDesc.set;
      Object.defineProperty(HTMLImageElement.prototype, "src", {
        ...imgSrcDesc,
        set(this: HTMLImageElement, value: string) {
          try {
            observeImageUrlAssignment(String(value));
          } catch {
            // Ignore.
          }
          return origSet.call(this, value);
        },
      });
    }
  } catch {
    // Ignore.
  }

  try {
    const origSetAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, value: string) {
      try {
        if (typeof name === "string" && name.toLowerCase() === "src") {
          const tag = this.tagName;
          if (tag === "SCRIPT") observeScriptUrlAssignment(String(value));
          else if (tag === "IMG") observeImageUrlAssignment(String(value));
        }
      } catch {
        // Ignore.
      }
      return origSetAttribute.call(this, name, value);
    };
  } catch {
    // Ignore.
  }

  try {
    const checkInsertedNode = (node: Node | null | undefined) => {
      if (!node || !(node instanceof Element)) return;
      if (node.tagName === "SCRIPT") {
        const src = (node as HTMLScriptElement).src;
        if (src) observeScriptUrlAssignment(src);
      }
    };
    const origAppendChild = Node.prototype.appendChild;
    Node.prototype.appendChild = function <T extends Node>(node: T): T {
      try {
        checkInsertedNode(node);
      } catch {
        // Ignore.
      }
      return origAppendChild.call(this, node) as T;
    };
    const origInsertBefore = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function <T extends Node>(
      node: T,
      child: Node | null
    ): T {
      try {
        checkInsertedNode(node);
      } catch {
        // Ignore.
      }
      return origInsertBefore.call(this, node, child) as T;
    };
  } catch {
    // Ignore.
  }

  function report(
    kind: "fetch" | "xhr" | "beacon",
    method: string,
    url: string,
    bodyText?: string,
    gtm?: MainWorldGtmInitiator,
    pageConsent?: MainWorldPageConsent
  ) {
    try {
      window.postMessage(
        {
          source: TOKEN,
          kind,
          method,
          url,
          bodyText,
          ...(gtm ? { gtm } : {}),
          ...(pageConsent ? { pageConsent } : {}),
        },
        "*"
      );
    } catch {
      // Ignore; a failed observation must not affect the request.
    }
  }

  // --- fetch ---
  const originalFetch = window.fetch.bind(window);
  window.fetch = function (...args: Parameters<typeof fetch>): Promise<Response> {
    try {
      const input = args[0];
      const init = args[1];
      const rawUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request)?.url;
      if (typeof rawUrl === "string") {
        const url = resolveUrl(rawUrl);
        const method = init?.method ?? (input as Request)?.method ?? "GET";
        const preBody = mayNeedBodyInspection(url, method)
          ? bodyToString(init?.body)
          : undefined;
        if (looksTracked(url, preBody)) {
          const gtm = detectGtmFromCallStack(new Error().stack, gtmLoadedScripts);
          const pageConsent = scanPageConsent();
          report(
            "fetch",
            method,
            url,
            preBody ?? bodyToString(init?.body),
            gtm,
            pageConsent
          );
        }
      }
    } catch {
      // Ignore.
    }
    return originalFetch.apply(this, args);
  };

  // --- XMLHttpRequest ---
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest & {
      __ndInfo?: { method: string; url: string; openStack?: string };
    },
    ...args: unknown[]
  ) {
    try {
      this.__ndInfo = {
        method: String(args[0]),
        url: String(args[1]),
        openStack: new Error().stack,
      };
    } catch {
      // Ignore.
    }
    return (originalOpen as (...o: unknown[]) => void).apply(this, args);
  };
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest & {
      __ndInfo?: { method: string; url: string; openStack?: string };
    },
    body?: Document | XMLHttpRequestBodyInit | null
  ) {
    try {
      const info = this.__ndInfo;
      if (info) {
        const url = resolveUrl(info.url);
        const preBody = mayNeedBodyInspection(url, info.method)
          ? bodyToString(body)
          : undefined;
        if (looksTracked(url, preBody)) {
          const gtm =
            detectGtmFromCallStack(new Error().stack, gtmLoadedScripts) ??
            detectGtmFromCallStack(info.openStack, gtmLoadedScripts);
          const pageConsent = scanPageConsent();
          report(
            "xhr",
            info.method,
            url,
            preBody ?? bodyToString(body),
            gtm,
            pageConsent
          );
        }
      }
    } catch {
      // Ignore.
    }
    return originalSend.call(this, body);
  };

  // --- navigator.sendBeacon ---
  const nativeSendBeacon = navigator.sendBeacon?.bind(navigator);
  if (nativeSendBeacon) {
    navigator.sendBeacon = function (
      url: string | URL,
      data?: BodyInit | null
    ): boolean {
      try {
        const href = resolveUrl(String(url));
        const preBody = mayNeedBodyInspection(href, "POST")
          ? bodyToString(data)
          : undefined;
        if (looksTracked(href, preBody)) {
          const gtm = detectGtmFromCallStack(new Error().stack, gtmLoadedScripts);
          const pageConsent = scanPageConsent();
          report(
            "beacon",
            "POST",
            href,
            preBody ?? bodyToString(data),
            gtm,
            pageConsent
          );
        }
      } catch {
        // Ignore.
      }
      return nativeSendBeacon(url, data);
    };
  }

  // --- resource loads (PerformanceObserver) ---
  // Feeds the background's detection chips with script/pixel sightings the
  // webRequest plane cannot see (see header note). Only tracker-matching
  // URLs are posted, batched to keep messaging cheap.
  if (typeof PerformanceObserver !== "undefined") {
    let pending: MainWorldResource[] = [];
    let flushTimer: number | undefined;

    const flush = () => {
      if (flushTimer !== undefined) {
        window.clearTimeout(flushTimer);
        flushTimer = undefined;
      }
      scanPageConsent();
      if (pending.length === 0) return;
      const resources = pending;
      pending = [];
      try {
        window.postMessage({ source: TOKEN, kind: "resources", resources }, "*");
      } catch {
        // A failed observation must not affect the page.
      }
    };

    const queue = (url: string, type: string | undefined) => {
      const gtm = recentInitiators.get(url);
      pending.push({
        url,
        ...(type ? { type } : {}),
        ...(gtm ? { gtm } : {}),
      });
      if (pending.length >= 50) {
        flush();
      } else if (flushTimer === undefined) {
        // Short window: detection chips should light up promptly.
        flushTimer = window.setTimeout(flush, 300);
      }
    };

    try {
      new PerformanceObserver((list) => {
        try {
          for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
            const url = entry.name;
            if (typeof url !== "string") continue;
            const resourceType =
              entry.initiatorType === "script" ? "script" : undefined;
            if (
              classifyBeacon(url) === null &&
              identifySdkScript(url, resourceType) === null
            ) {
              continue;
            }
            queue(url, entry.initiatorType);
          }
        } catch {
          // Ignore.
        }
      }).observe({ type: "resource", buffered: true });
    } catch {
      // Engines that reject unknown entry types; observation is best-effort.
    }

    window.addEventListener("pagehide", flush);
  }
})();
