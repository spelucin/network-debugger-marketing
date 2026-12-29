// Browser-observable server-side tracking detection:
//   1. Direct Conversions API / Events API / Measurement Protocol endpoints
//   2. Server-Side Google Tag Manager (sGTM) custom subdomains & managed hosts
//   3. Meta Conversions API Gateway (CAPIG) first-party endpoints
//   4. First-party CNAME / reverse-proxy collectors (Adobe, Segment, Amplitude, Mixpanel)

import type {
  Platform,
  ServerSideBadge,
  ServerSideInfo,
  ServerSideKind,
} from "../../core/types";
import { isPlainObject, parseFormBody, tryJsonParse } from "../../core/url";

export interface ServerSideHit {
  platform: Platform;
  kind: ServerSideKind;
  badge: ServerSideBadge;
  label: string;
  host: string;
  endpoint: string;
  provider?: string;
  /** Present when the request is a server-hosted tag loader script. */
  isLoader?: boolean;
  /** Extracted container / measurement / conversion ID when present. */
  scriptId?: string;
}

const STANDARD_GOOGLE_HOSTS = [
  "googletagmanager.com",
  "google-analytics.com",
  "analytics.google.com",
  "doubleclick.net",
  "googleadservices.com",
  "googlesyndication.com",
  "adservice.google.com",
  "adtrafficquality.google",
  "googletagservices.com",
  "2mdn.net",
  "merchant-center-analytics.goog",
  "google.com",
];

const STANDARD_META_HOSTS = ["facebook.com", "facebook.net"];

const STANDARD_ADOBE_HOSTS = [
  "2o7.net",
  "omtrdc.net",
  "omniture.com",
  "demdex.net",
  "adobedc.net",
  "adobedtm.com",
  "adobe.com",
  "everesttech.net",
];

const STANDARD_SEGMENT_HOSTS = [
  "segment.io",
  "segment.com",
  "tealiumiq.com",
  "tiqcdn.com",
];

const STANDARD_AMPLITUDE_HOSTS = ["amplitude.com"];
const STANDARD_MIXPANEL_HOSTS = ["mixpanel.com", "mxpnl.com"];

const SGTM_PROVIDER_SUFFIXES: ReadonlyArray<{ suffix: string; provider: string }> = [
  { suffix: "stape.io", provider: "Stape" },
  { suffix: "stape.net", provider: "Stape" },
  { suffix: "stape.ac", provider: "Stape" },
  { suffix: "stape.gl", provider: "Stape" },
  { suffix: "stape.ma", provider: "Stape" },
  { suffix: "taggrs.io", provider: "TAGGRS" },
  { suffix: "addingwell.com", provider: "Addingwell" },
  { suffix: "run.app", provider: "Google Cloud" },
  { suffix: "cloudfunctions.net", provider: "Google Cloud" },
];

function hostMatchesAny(host: string, suffixes: readonly string[]): boolean {
  return suffixes.some((s) => host === s || host.endsWith(`.${s}`));
}

export function detectSgtmProvider(hostname: string): string | undefined {
  const host = hostname.toLowerCase();
  for (const entry of SGTM_PROVIDER_SUFFIXES) {
    if (host === entry.suffix || host.endsWith(`.${entry.suffix}`)) {
      return entry.provider;
    }
  }
  return undefined;
}

const GTM_ID_RE = /^(?:GTM|GT)-[A-Z0-9]+$/i;
const GA4_ID_RE = /^G-[A-Z0-9]+$/i;
const UA_ID_RE = /^UA-\d+-\d+$/i;
const ADS_ID_RE = /^AW-\d+$/i;
const OTHER_GTAG_ID_RE = /^(?:GT|DC|MC)-[A-Z0-9]+$/i;

function collapseSlashes(pathname: string): string {
  return pathname.replace(/\/{2,}/g, "/");
}

function isSegmentEventShape(val: unknown): boolean {
  if (!isPlainObject(val)) return false;
  const hasActor =
    (typeof val.anonymousId === "string" && val.anonymousId.length > 0) ||
    (typeof val.userId === "string" && val.userId.length > 0);
  const hasSegmentMeta =
    (typeof val.messageId === "string" && val.messageId.length > 0) ||
    (typeof val.writeKey === "string" && val.writeKey.length > 0) ||
    isPlainObject(val.context);
  return hasActor && hasSegmentMeta;
}

function decodeBase64Json(encoded: string): unknown {
  try {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "="
    );
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return tryJsonParse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

function isMixpanelPayload(val: unknown): boolean {
  const item = Array.isArray(val) ? val[0] : val;
  if (!isPlainObject(item)) return false;
  if (typeof item.event !== "string" || !item.event) return false;
  const props = item.properties;
  return isPlainObject(props) && typeof props.token === "string" && props.token.length > 0;
}

/**
 * Fast pre-check used by `main-world.ts` to decide whether a POST body should
 * be serialized before calling `looksTracked(url, bodyText)`. Returns true only
 * for the narrow set of first-party proxy paths whose detection depends on JSON/form body shape.
 */
export function mayNeedBodyInspection(rawUrl: string, method?: string): boolean {
  if (method && method.toUpperCase() !== "POST") return false;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  const path = collapseSlashes(url.pathname).replace(/\/+$/, "");
  return (
    path.endsWith("/events") ||
    /\/v1\/(?:t|p|i|g|a|track|page|identify|group|alias|batch)$/.test(path) ||
    path.endsWith("/httpapi") ||
    path.endsWith("/track")
  );
}

/** Detect whether a request targets a server-side tagging, CAPI, or 1P collector endpoint. */
export function detectServerSide(
  url: URL,
  bodyText?: string
): ServerSideHit | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (!host) return null;

  const path = collapseSlashes(url.pathname);
  const trimmedPath = path.length > 1 ? path.replace(/\/+$/, "") : path;
  const params = url.searchParams;

  // ── 1. Direct CAPI / Events API / Measurement Protocol endpoints ──────────
  if (
    host === "graph.facebook.com" &&
    /^\/(?:v\d+\.\d+\/)?\d+\/events$/.test(trimmedPath)
  ) {
    return {
      platform: "meta",
      kind: "capi",
      badge: "CAPI",
      label: "Meta Conversions API",
      host,
      endpoint: trimmedPath,
    };
  }

  if (
    host === "business-api.tiktok.com" &&
    (trimmedPath.includes("/pixel/track") ||
      trimmedPath.includes("/pixel/batch") ||
      trimmedPath.includes("/event/track"))
  ) {
    return {
      platform: "tiktok",
      kind: "capi",
      badge: "CAPI",
      label: "TikTok Events API",
      host,
      endpoint: trimmedPath,
    };
  }

  if (
    (host === "bzr.openai.com" || host.endsWith(".bzr.openai.com")) &&
    trimmedPath === "/v1/events"
  ) {
    return {
      platform: "openai_ads",
      kind: "capi",
      badge: "CAPI",
      label: "OpenAI Ads Conversions API",
      host,
      endpoint: trimmedPath,
    };
  }

  if (host === "gcp.api.snapchat.com" && /\/conversion\b/i.test(trimmedPath)) {
    return {
      platform: "snapchat",
      kind: "capi",
      badge: "CAPI",
      label: "Snapchat Conversions API",
      host,
      endpoint: trimmedPath,
    };
  }

  if (
    (hostMatchesAny(host, ["google-analytics.com", "analytics.google.com"])) &&
    trimmedPath === "/mp/collect"
  ) {
    return {
      platform: "ga4",
      kind: "capi",
      badge: "MP",
      label: "GA4 Measurement Protocol",
      host,
      endpoint: "/mp/collect",
    };
  }

  // ── 2. Server-Side Google Tag Manager (sGTM) ──────────────────────────────
  if (!hostMatchesAny(host, STANDARD_GOOGLE_HOSTS)) {
    const provider = detectSgtmProvider(host);
    const allowPrefixed = provider !== undefined;
    const id = params.get("id") ?? "";
    const tid = params.get("tid") ?? params.get("measurement_id") ?? "";
    const v = params.get("v");

    // 2a. GTM container loader (/gtm.js?id=GTM-... or Stape custom /*.js?id=GTM-...)
    const isRootGtmJs = trimmedPath === "/gtm.js";
    const isPrefixedGtmJs = allowPrefixed && trimmedPath.endsWith("/gtm.js");
    const isStapeCustomJs =
      trimmedPath.endsWith(".js") &&
      !trimmedPath.endsWith("/gtm.js") &&
      !trimmedPath.endsWith("/gtag/js");
    if ((isRootGtmJs || isPrefixedGtmJs || isStapeCustomJs) && GTM_ID_RE.test(id)) {
      return {
        platform: "gtm",
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host,
        endpoint: trimmedPath,
        ...(provider ? { provider } : {}),
        isLoader: true,
        scriptId: id.toUpperCase(),
      };
    }

    // 2b. gtag.js / gtag/destination on sGTM domain
    const isRootGtag =
      trimmedPath === "/gtag/js" || trimmedPath === "/gtag/destination";
    const isPrefixedGtag =
      allowPrefixed &&
      (trimmedPath.endsWith("/gtag/js") ||
        trimmedPath.endsWith("/gtag/destination"));
    if (isRootGtag || isPrefixedGtag) {
      const isDest = trimmedPath.endsWith("/gtag/destination");
      if (ADS_ID_RE.test(id)) {
        return {
          platform: "google_ads",
          kind: "sgtm",
          badge: "sGTM",
          label: "Server-Side GTM",
          host,
          endpoint: trimmedPath,
          ...(provider ? { provider } : {}),
          isLoader: true,
          scriptId: id.toUpperCase(),
        };
      }
      if (!isDest && GA4_ID_RE.test(id)) {
        return {
          platform: "ga4",
          kind: "sgtm",
          badge: "sGTM",
          label: "Server-Side GTM",
          host,
          endpoint: trimmedPath,
          ...(provider ? { provider } : {}),
          isLoader: true,
          scriptId: id.toUpperCase(),
        };
      }
      if (OTHER_GTAG_ID_RE.test(id) || GTM_ID_RE.test(id)) {
        return {
          platform: "gtm",
          kind: "sgtm",
          badge: "sGTM",
          label: "Server-Side GTM",
          host,
          endpoint: trimmedPath,
          ...(provider ? { provider } : {}),
          isLoader: true,
          scriptId: id.toUpperCase(),
        };
      }
    }

    // 2c. sGTM GA4 / UA collect endpoints (root-mounted, managed-provider, or Stape custom GA4 path)
    const isRootCollect = /^\/(?:(?:g|j|mp|r)\/)?collect$/.test(trimmedPath);
    const isPrefixedCollect =
      allowPrefixed && /\/(?:(?:g|j|mp|r)\/)?collect$/.test(trimmedPath);
    const isPrefixedStandardGa4Collect =
      !isRootCollect && /\/(?:g|j|mp)\/collect$/.test(trimmedPath);

    if (isRootCollect || isPrefixedCollect) {
      if (v === "1" || UA_ID_RE.test(tid)) {
        return {
          platform: "universal_analytics",
          kind: "sgtm",
          badge: "sGTM",
          label: "Server-Side GTM",
          host,
          endpoint: trimmedPath,
          ...(provider ? { provider } : {}),
        };
      }
      const isGa4 =
        GA4_ID_RE.test(tid) ||
        (v === "2" &&
          (params.has("en") ||
            params.has("gtm") ||
            params.has("cid") ||
            params.has("_p")));
      if (isGa4) {
        return {
          platform: "ga4",
          kind: "sgtm",
          badge: "sGTM",
          label: "Server-Side GTM",
          host,
          endpoint: trimmedPath,
          ...(provider ? { provider } : {}),
        };
      }
    } else if (
      !isPrefixedStandardGa4Collect &&
      v === "2" &&
      GA4_ID_RE.test(tid) &&
      (params.has("cid") || params.has("en"))
    ) {
      // Stape / custom sGTM GA4 client with renamed collect path (e.g. /data or /c)
      return {
        platform: "ga4",
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host,
        endpoint: trimmedPath,
        ...(provider ? { provider } : {}),
      };
    }

    // 2d. sGTM Google Ads consent-mode, conversion linker & service_worker
    const isRootCcm = /^\/ccm\/(?:s\/)?collect$/.test(trimmedPath);
    const isPrefixedCcm = allowPrefixed && /\/ccm\/(?:s\/)?collect$/.test(trimmedPath);
    if (
      (isRootCcm || isPrefixedCcm) &&
      (params.has("gtm") || params.has("auid") || ADS_ID_RE.test(tid))
    ) {
      return {
        platform: "google_ads",
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host,
        endpoint: trimmedPath,
        ...(provider ? { provider } : {}),
      };
    }

    const isRootPagead =
      /^\/pagead\/(?:landing|conversion(?:\/\d+)?|viewthroughconversion(?:\/\d+)?|1p-user-list(?:\/\d+)?)$/.test(
        trimmedPath
      );
    const isPrefixedPagead =
      allowPrefixed &&
      /\/pagead\/(?:landing|conversion(?:\/\d+)?|viewthroughconversion(?:\/\d+)?|1p-user-list(?:\/\d+)?)$/.test(
        trimmedPath
      );
    if (
      (isRootPagead || isPrefixedPagead) &&
      (params.has("gtm") ||
        params.has("aw_id") ||
        params.has("gclid") ||
        params.has("id") ||
        params.has("label") ||
        params.has("data"))
    ) {
      return {
        platform: "google_ads",
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host,
        endpoint: trimmedPath,
        ...(provider ? { provider } : {}),
      };
    }

    if (
      trimmedPath.startsWith("/_/service_worker/") &&
      (params.has("origin") || params.has("gtm") || trimmedPath.endsWith("/sw_iframe.html"))
    ) {
      return {
        platform: "gtm",
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host,
        endpoint: trimmedPath,
        ...(provider ? { provider } : {}),
      };
    }
  }

  // ── 3. Meta Conversions API Gateway (CAPIG) on first-party hosts ──────────
  if (!hostMatchesAny(host, STANDARD_META_HOSTS)) {
    if (
      trimmedPath === "/tr" &&
      /^\d{6,}$/.test(params.get("id") ?? "") &&
      (params.has("ev") || params.has("dl") || params.has("_fbp"))
    ) {
      return {
        platform: "meta",
        kind: "capi_gateway",
        badge: "CAPI",
        label: "Meta CAPI Gateway",
        host,
        endpoint: "/tr",
      };
    }

    if (
      (trimmedPath === "/events" ||
        trimmedPath.endsWith("/capi/events") ||
        /^\/(?:v\d+\.\d+\/)?\d+\/events$/.test(trimmedPath)) &&
      typeof bodyText === "string" &&
      bodyText.includes("event_name")
    ) {
      const parsed = tryJsonParse(bodyText);
      const list = isPlainObject(parsed) && Array.isArray(parsed.data) ? parsed.data : null;
      const first = list?.find(isPlainObject);
      if (
        first &&
        typeof first.event_name === "string" &&
        (first.event_time !== undefined ||
          typeof first.action_source === "string" ||
          isPlainObject(first.user_data))
      ) {
        return {
          platform: "meta",
          kind: "capi_gateway",
          badge: "CAPI",
          label: "Meta CAPI Gateway",
          host,
          endpoint: trimmedPath,
        };
      }
    }
  }

  // ── 4. First-Party Collector & CNAME Proxies ──────────────────────────────
  if (!hostMatchesAny(host, STANDARD_ADOBE_HOSTS)) {
    if (/^\/b\/ss\/[^/]+\/(?:1|0|10)\//.test(trimmedPath)) {
      return {
        platform: "adobe",
        kind: "first_party_proxy",
        badge: "1P",
        label: "Adobe First-Party Collection",
        host,
        endpoint: trimmedPath,
      };
    }
    if (
      /^\/ee\/(?:[a-z0-9-]+\/)?v\d+\/(?:interact|collect)\b/.test(trimmedPath) &&
      params.has("configId")
    ) {
      return {
        platform: "adobe",
        kind: "first_party_proxy",
        badge: "1P",
        label: "Adobe First-Party Edge",
        host,
        endpoint: trimmedPath,
      };
    }
  }

  if (
    !hostMatchesAny(host, STANDARD_SEGMENT_HOSTS) &&
    /\/v1\/(?:t|p|i|g|a|track|page|identify|group|alias|batch)$/.test(trimmedPath) &&
    typeof bodyText === "string" &&
    bodyText.trim().startsWith("{")
  ) {
    const parsed = tryJsonParse(bodyText);
    if (isPlainObject(parsed)) {
      const matches = Array.isArray(parsed.batch)
        ? parsed.batch.some(isSegmentEventShape)
        : isSegmentEventShape(parsed);
      if (matches) {
        return {
          platform: "segment",
          kind: "first_party_proxy",
          badge: "1P",
          label: "Segment First-Party Proxy",
          host,
          endpoint: trimmedPath,
        };
      }
    }
  }

  if (
    !hostMatchesAny(host, STANDARD_AMPLITUDE_HOSTS) &&
    (trimmedPath === "/2/httpapi" || trimmedPath.endsWith("/httpapi")) &&
    typeof bodyText === "string" &&
    bodyText.includes("api_key")
  ) {
    const parsed = tryJsonParse(bodyText);
    if (
      isPlainObject(parsed) &&
      typeof parsed.api_key === "string" &&
      parsed.api_key.length > 0 &&
      Array.isArray(parsed.events) &&
      parsed.events.some((e) => isPlainObject(e) && typeof e.event_type === "string")
    ) {
      return {
        platform: "amplitude",
        kind: "first_party_proxy",
        badge: "1P",
        label: "Amplitude First-Party Proxy",
        host,
        endpoint: trimmedPath,
      };
    }
  }

  if (
    !hostMatchesAny(host, STANDARD_MIXPANEL_HOSTS) &&
    trimmedPath.endsWith("/track")
  ) {
    const queryData = params.get("data");
    if (queryData) {
      const decoded = decodeBase64Json(queryData);
      if (isMixpanelPayload(decoded)) {
        return {
          platform: "mixpanel",
          kind: "first_party_proxy",
          badge: "1P",
          label: "Mixpanel First-Party Proxy",
          host,
          endpoint: trimmedPath,
        };
      }
    } else if (typeof bodyText === "string" && bodyText.length > 0) {
      const trimmed = bodyText.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        if (isMixpanelPayload(tryJsonParse(trimmed))) {
          return {
            platform: "mixpanel",
            kind: "first_party_proxy",
            badge: "1P",
            label: "Mixpanel First-Party Proxy",
            host,
            endpoint: trimmedPath,
          };
        }
      } else if (trimmed.includes("data=")) {
        const form = parseFormBody(trimmed);
        const formData = typeof form.data === "string" ? form.data : undefined;
        if (formData && isMixpanelPayload(decodeBase64Json(formData))) {
          return {
            platform: "mixpanel",
            kind: "first_party_proxy",
            badge: "1P",
            label: "Mixpanel First-Party Proxy",
            host,
            endpoint: trimmedPath,
          };
        }
      }
    }
  }

  return null;
}

/** String-safe wrapper around `detectServerSide`. */
export function detectServerSideUrl(
  rawUrl: string | undefined,
  bodyText?: string
): ServerSideHit | null {
  if (!rawUrl) return null;
  try {
    return detectServerSide(new URL(rawUrl), bodyText);
  } catch {
    return null;
  }
}

/** Convert a detection hit into persisted `ServerSideInfo` metadata. */
export function toServerSideInfo(hit: ServerSideHit): ServerSideInfo {
  return {
    kind: hit.kind,
    badge: hit.badge,
    label: hit.label,
    host: hit.host,
    endpoint: hit.endpoint,
    ...(hit.provider ? { provider: hit.provider } : {}),
  };
}
