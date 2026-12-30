import type { MarketingRequest, Platform } from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { bareName } from "../../definitions";
import { isPurchaseRequest } from "./ecommerce";
import {
  getConsentInfo,
  getGatewayInfo,
  getGtmInfo,
  getServerSideInfo,
  isConsentRequest,
  isEcommerceRequest,
  isGatewayRequest,
  isGtmRequest,
  isServerSideRequest,
  type SignalFilter,
} from "./signals";

export type PlatformFilter = "all" | Platform;
export type { SignalFilter };

export const PURCHASE_EVENT_FILTER = "__purchases__";

export function hasActiveFilters(filters: FilterState): boolean {
  const signal = filters.signal ?? "all";
  return (
    filters.platform !== "all" ||
    filters.event !== "" ||
    filters.query !== "" ||
    signal !== "all"
  );
}

export interface FilterState {
  platform: PlatformFilter;
  event: string;
  query: string;
  signal?: SignalFilter;
}

export const DEFAULT_FILTERS: FilterState = {
  platform: "all",
  event: "",
  query: "",
  signal: "all",
};

/**
 * Restricts a request list to a single tab. Never mutates the source list,
 * so switching tabs preserves every tab's history.
 *
 * When the active tab id is unknown (worker could not resolve it), the full
 * list is returned so the panel is never blank.
 */
export function filterByTab(
  requests: MarketingRequest[],
  activeTabId: number | undefined
): MarketingRequest[] {
  if (activeTabId === undefined) return requests;
  return requests.filter((r) => r.tabId === activeTabId);
}

export function requestId(request: MarketingRequest): string {
  const meta = request.decoded?.meta;
  return (
    (typeof meta?.measurementId === "string" && meta.measurementId) ||
    (typeof meta?.conversionId === "string" && meta.conversionId) ||
    (typeof meta?.pixelId === "string" && meta.pixelId) ||
    (typeof meta?.projectId === "string" && meta.projectId) ||
    ""
  );
}

function searchableText(request: MarketingRequest): string {
  const parts: string[] = [
    PLATFORM_INFO[request.platform].label,
    PLATFORM_INFO[request.platform].shortLabel,
    request.eventName ?? "",
    request.url,
    requestId(request),
  ];
  const decoded = request.decoded;
  if (decoded) {
    for (const p of [
      ...decoded.standardParameters,
      ...decoded.customParameters,
      ...decoded.contextParameters,
    ]) {
      parts.push(p.key, p.label);
      if (p.value !== undefined && p.value !== null) parts.push(String(p.value));
    }
    if (decoded.ecommerce) {
      if (decoded.ecommerce.transaction_id) {
        parts.push(decoded.ecommerce.transaction_id);
      }
      for (const item of decoded.ecommerce.items) {
        parts.push(
          String(item.item_id ?? ""),
          String(item.item_name ?? ""),
          String(item.brand ?? ""),
          String(item.category ?? ""),
          String(item.item_variant ?? "")
        );
      }
    }
    if (typeof decoded.meta.eventId === "string" && decoded.meta.eventId) {
      parts.push(decoded.meta.eventId);
    }
  }
  const ss = getServerSideInfo(request);
  if (ss) {
    parts.push(
      "server-side",
      ss.badge,
      ss.label,
      ss.host,
      ss.endpoint ?? "",
      ss.provider ?? ""
    );
  }
  const gtg = getGatewayInfo(request);
  if (gtg) {
    parts.push("gtg", "google tag gateway", gtg.host, gtg.pathPrefix);
  }
  const gtm = getGtmInfo(request);
  if (gtm) {
    parts.push("gtm", "google tag manager", gtm.containerId ?? "", gtm.method);
  }
  const consent = getConsentInfo(request);
  if (consent) {
    parts.push(
      "consent",
      "consent mode",
      consent.protocol,
      `consent:${consent.overall}`,
      consent.overall
    );
    if (consent.cookielessPing) parts.push("cookieless", "cookieless ping");
    for (const sig of consent.signals) {
      parts.push(sig.key, sig.label, `${sig.key}:${sig.status}`);
    }
    if (consent.raw?.gcs) parts.push(consent.raw.gcs);
    if (consent.raw?.gcd) parts.push(consent.raw.gcd);
    if (consent.raw?.dma) parts.push("dma");
    if (consent.raw?.ldu) parts.push("ldu", "limited data use");
    if (consent.raw?.gdprConsent) parts.push("tcf", "gdpr");
    if (consent.raw?.usPrivacy) parts.push("ccpa", "us_privacy", consent.raw.usPrivacy);
    if (consent.raw?.gpp) parts.push("gpp");
  }
  for (const [k, v] of Object.entries(request.queryParams)) {
    parts.push(k, Array.isArray(v) ? v.join(" ") : v);
  }
  return parts.join("\n").toLowerCase();
}

export function matchesQuery(request: MarketingRequest, query: string): boolean {
  if (!query) return true;
  return searchableText(request).includes(query.toLowerCase());
}

export function filterRequests(
  requests: MarketingRequest[],
  filters: FilterState
): MarketingRequest[] {
  const signal = filters.signal ?? "all";
  return requests.filter((r) => {
    if (filters.platform !== "all" && r.platform !== filters.platform) return false;
    if (signal === "purchase" && !isPurchaseRequest(r)) return false;
    if (signal === "ecommerce" && !isEcommerceRequest(r)) return false;
    if (signal === "gtm" && !isGtmRequest(r)) return false;
    if (signal === "consent" && !isConsentRequest(r)) return false;
    if (signal === "server_side" && !isServerSideRequest(r)) return false;
    if (signal === "gtg" && !isGatewayRequest(r)) return false;
    if (filters.event === PURCHASE_EVENT_FILTER) {
      if (!isPurchaseRequest(r)) return false;
    } else if (filters.event && r.eventName !== filters.event) {
      return false;
    }
    if (filters.query && !matchesQuery(r, filters.query)) return false;
    return true;
  });
}

export function collectEvents(requests: MarketingRequest[]): string[] {
  const seen = new Set<string>();
  for (const r of requests) {
    if (r.eventName) seen.add(r.eventName);
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

/**
 * Groups requests by platform for the grouped view. Capture order within a
 * section is preserved; sections are ordered by their most recent request so
 * the platform currently firing sits on top. The unknown bucket always sinks
 * to the bottom.
 */
export function groupByPlatform(
  requests: MarketingRequest[]
): Array<{ platform: Platform; requests: MarketingRequest[] }> {
  const sections = new Map<Platform, MarketingRequest[]>();
  for (const r of requests) {
    const list = sections.get(r.platform);
    if (list) list.push(r);
    else sections.set(r.platform, [r]);
  }
  return [...sections.entries()]
    .map(([platform, list]) => ({ platform, requests: list }))
    .sort((a, b) => {
      if (a.platform === "unknown") return 1;
      if (b.platform === "unknown") return -1;
      const aNewest = a.requests[a.requests.length - 1]?.timestamp ?? 0;
      const bNewest = b.requests[b.requests.length - 1]?.timestamp ?? 0;
      return bNewest - aNewest;
    });
}

export { bareName };