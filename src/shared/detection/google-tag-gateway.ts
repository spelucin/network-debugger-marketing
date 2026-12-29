// First-party Google Tag Gateway (for advertisers) detection.
//
// Sites using Google Tag Gateway proxy Google tag loaders (gtm.js, gtag/js)
// and measurement beacons (/g/collect, /ccm/collect, /pagead/...) through
// their own domain under a configurable path prefix (commonly /metrics).
//
// Because manifest host_permissions do not include <all_urls>, webRequest never
// sees these first-party requests. The MAIN-world hooks and PerformanceObserver
// do see them, so matching here lets both capture and the observation plane
// recognize GTG traffic without widening extension permissions.

import type { GatewayInfo, Platform } from "../../core/types";
import { detectSgtmProvider } from "./server-side";

export type GoogleTagGatewayKind =
  | "gtm_loader"
  | "gtag_loader"
  | "ga4_collect"
  | "ads_collect";

export interface GoogleTagGatewayHit {
  kind: GoogleTagGatewayKind;
  platform: Platform;
  /** First-party hostname serving the gateway (lowercased). */
  host: string;
  /** Mount path prefix before the Google suffix, e.g. "/metrics" or "/". */
  pathPrefix: string;
  /** Extracted container/measurement/conversion ID when present. */
  scriptId?: string;
}

const STANDARD_GOOGLE_HOST_SUFFIXES = [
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
];

function isStandardGoogleHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return STANDARD_GOOGLE_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

// Google Tag Gateway mounts under a non-empty first-party path prefix
// (e.g. /metrics, /gtg, /custom/analytics). Requiring at least one prefix
// segment avoids false positives and distinguishes GTG from root-mounted paths.
const GTM_LOADER_RE = /^(\/[^/]+(?:\/[^/]+)*)\/gtm\.js$/;
const GTAG_LOADER_RE = /^(\/[^/]+(?:\/[^/]+)*)\/gtag\/(?:js|destination)$/;
const GA4_COLLECT_RE = /^(\/[^/]+(?:\/[^/]+)*)\/(?:g|j|mp)\/collect$/;
const ADS_CCM_RE = /^(\/[^/]+(?:\/[^/]+)*)\/ccm\/(?:s\/)?collect$/;
const ADS_PAGEAD_RE =
  /^(\/[^/]+(?:\/[^/]+)*)\/pagead\/(?:landing|conversion(?:\/\d+)?|viewthroughconversion(?:\/\d+)?|1p-user-list(?:\/\d+)?)\/?$/;

const GTM_ID_RE = /^(?:GTM|GT)-[A-Z0-9]+$/i;
const GA4_ID_RE = /^G-[A-Z0-9]+$/i;
const ADS_ID_RE = /^AW-\d+$/i;
const OTHER_GTAG_ID_RE = /^(?:GT|DC|MC)-[A-Z0-9]+$/i;

function normalizePrefix(prefix: string): string {
  const cleaned = prefix.replace(/\/+$/, "");
  return cleaned === "" ? "/" : cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

function collapseSlashes(pathname: string): string {
  return pathname.replace(/\/{2,}/g, "/");
}

/** Detect whether a parsed URL is a first-party Google Tag Gateway request. */
export function detectGoogleTagGateway(url: URL): GoogleTagGatewayHit | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (!host || isStandardGoogleHost(host) || detectSgtmProvider(host) !== undefined) {
    return null;
  }

  const path = collapseSlashes(url.pathname);
  const params = url.searchParams;
  const id = params.get("id") ?? "";

  // 1. GTM loader: /<prefix>/gtm.js?id=GTM-... (or GT-...)
  const gtmMatch = path.match(GTM_LOADER_RE);
  if (gtmMatch && GTM_ID_RE.test(id)) {
    return {
      kind: "gtm_loader",
      platform: "gtm",
      host,
      pathPrefix: normalizePrefix(gtmMatch[1] ?? ""),
      scriptId: id.toUpperCase(),
    };
  }

  // 2. gtag loader/destination: /<prefix>/gtag/js?id=G-... | AW-... | GT-...
  const gtagMatch = path.match(GTAG_LOADER_RE);
  if (gtagMatch) {
    const pathPrefix = normalizePrefix(gtagMatch[1] ?? "");
    const isDestination = path.endsWith("/gtag/destination");
    if (ADS_ID_RE.test(id)) {
      return {
        kind: "gtag_loader",
        platform: "google_ads",
        host,
        pathPrefix,
        scriptId: id.toUpperCase(),
      };
    }
    if (!isDestination && GA4_ID_RE.test(id)) {
      return {
        kind: "gtag_loader",
        platform: "ga4",
        host,
        pathPrefix,
        scriptId: id.toUpperCase(),
      };
    }
    if (OTHER_GTAG_ID_RE.test(id)) {
      return {
        kind: "gtag_loader",
        platform: "gtm",
        host,
        pathPrefix,
        scriptId: id.toUpperCase(),
      };
    }
  }

  // 3. GA4 collect: /<prefix>/(g|j|mp)/collect with tid=G-... or v=2 + (en|gtm)
  const ga4Match = path.match(GA4_COLLECT_RE);
  if (ga4Match) {
    const tid = params.get("tid") ?? "";
    const v = params.get("v");
    const isGa4 =
      GA4_ID_RE.test(tid) ||
      (v === "2" && (params.has("en") || params.has("gtm")));
    if (isGa4) {
      return {
        kind: "ga4_collect",
        platform: "ga4",
        host,
        pathPrefix: normalizePrefix(ga4Match[1] ?? ""),
      };
    }
  }

  // 4. Google Ads consent-mode / conversion beacons
  const ccmMatch = path.match(ADS_CCM_RE);
  if (ccmMatch) {
    const tid = params.get("tid") ?? "";
    if (params.has("gtm") || params.has("auid") || ADS_ID_RE.test(tid)) {
      return {
        kind: "ads_collect",
        platform: "google_ads",
        host,
        pathPrefix: normalizePrefix(ccmMatch[1] ?? ""),
      };
    }
  }

  const pageadMatch = path.match(ADS_PAGEAD_RE);
  if (pageadMatch) {
    if (
      params.has("gtm") ||
      params.has("aw_id") ||
      params.has("gclid") ||
      params.has("id") ||
      params.has("label") ||
      params.has("data")
    ) {
      return {
        kind: "ads_collect",
        platform: "google_ads",
        host,
        pathPrefix: normalizePrefix(pageadMatch[1] ?? ""),
      };
    }
  }

  return null;
}

/** String-safe wrapper around detectGoogleTagGateway. */
export function detectGoogleTagGatewayUrl(
  rawUrl: string | undefined
): GoogleTagGatewayHit | null {
  if (!rawUrl) return null;
  try {
    return detectGoogleTagGateway(new URL(rawUrl));
  } catch {
    return null;
  }
}

/** Convert a detection hit into the persisted GatewayInfo shape. */
export function toGatewayInfo(hit: GoogleTagGatewayHit): GatewayInfo {
  return {
    kind: "google_tag_gateway",
    host: hit.host,
    pathPrefix: hit.pathPrefix,
  };
}
