import type {
  ConsentInfo,
  GatewayInfo,
  GtmOriginInfo,
  GtmOriginMethod,
  MarketingRequest,
  Platform,
  ServerSideInfo,
} from "../../core/types";
import { hasEcommerceContent, isPurchaseRequest } from "./ecommerce";

export type SignalFilter =
  | "all"
  | "purchase"
  | "ecommerce"
  | "gtm"
  | "consent"
  | "server_side"
  | "gtg";

export function getServerSideInfo(
  request: MarketingRequest
): ServerSideInfo | undefined {
  return request.decoded?.serverSide ?? request.serverSide;
}

export function getGatewayInfo(
  request: MarketingRequest
): GatewayInfo | undefined {
  return request.decoded?.gateway ?? request.gateway;
}

export function getGtmInfo(
  request: MarketingRequest
): GtmOriginInfo | undefined {
  if (
    request.platform === "gtm" &&
    request.eventName !== "Tag Load" &&
    request.eventName !== "Destination Load"
  ) {
    return undefined;
  }
  return request.decoded?.gtm ?? request.gtm;
}

export function getConsentInfo(
  request: MarketingRequest
): ConsentInfo | undefined {
  return request.decoded?.consent ?? request.consent;
}

export function isServerSideRequest(request: MarketingRequest): boolean {
  return Boolean(getServerSideInfo(request));
}

export function isGatewayRequest(request: MarketingRequest): boolean {
  return Boolean(getGatewayInfo(request));
}

export function isGtmRequest(request: MarketingRequest): boolean {
  return Boolean(getGtmInfo(request));
}

export function isConsentRequest(request: MarketingRequest): boolean {
  return Boolean(getConsentInfo(request));
}

export function isEcommerceRequest(request: MarketingRequest): boolean {
  return (
    isPurchaseRequest(request) ||
    hasEcommerceContent(request.decoded?.ecommerce)
  );
}

export function formatGtmMethodLabel(method: GtmOriginMethod): string {
  switch (method) {
    case "stack":
      return "Direct GTM tag execution";
    case "sdk":
      return "GTM-loaded SDK";
    case "parameter":
      return "GTM protocol signature";
  }
}

export function formatGtmTitle(gtm: GtmOriginInfo): string {
  const base =
    gtm.method === "sdk"
      ? "Sent via GTM-loaded SDK"
      : "Sent via Google Tag Manager";
  return gtm.containerId ? `${base} · ${gtm.containerId}` : base;
}

export function formatConsentBadgeLabel(consent: ConsentInfo): string {
  switch (consent.overall) {
    case "granted":
      return "Consent ✓";
    case "denied":
      return consent.raw?.ldu ? "LDU" : "Consent ✕";
    case "partial":
      return "Consent ◐";
    case "configured":
      if (consent.raw?.gdprConsent) return "TCF";
      if (consent.raw?.gpp) return "GPP";
      return "Privacy";
  }
}

export function formatConsentOverallLabel(consent: ConsentInfo): string {
  switch (consent.overall) {
    case "granted":
      return "Granted";
    case "denied":
      return consent.raw?.ldu ? "Restricted" : "Denied";
    case "partial":
      return "Partial";
    case "configured":
      return "Configured";
  }
}

export function formatConsentTitle(consent: ConsentInfo): string {
  const parts: string[] = [consent.protocol];
  if (consent.signals.length > 0) {
    const summary = consent.signals
      .map((s) => `${s.key}: ${s.status}${s.origin ? ` (${s.origin})` : ""}`)
      .join(" · ");
    parts.push(summary);
  }
  if (consent.cookielessPing) {
    parts.push("cookieless ping");
  }
  return parts.join(" — ");
}

const CAPI_DEDUP_PLATFORMS: ReadonlySet<Platform> = new Set([
  "meta",
  "tiktok",
  "openai_ads",
  "pinterest",
  "reddit",
  "snapchat",
]);

const NON_EVENT_NAMES = /^(sdk load|config|inferred events|identity|tpm)$/i;

/**
 * Returns the browser-side deduplication `event_id` when a client pixel hit
 * carries a key used to deduplicate against a paired backend CAPI event.
 */
export function getDeduplicationEventId(
  request: MarketingRequest
): string | undefined {
  if (!CAPI_DEDUP_PLATFORMS.has(request.platform)) return undefined;
  if (isServerSideRequest(request)) return undefined;
  const decoded = request.decoded;
  if (!decoded || NON_EVENT_NAMES.test(decoded.eventName)) return undefined;
  const raw = decoded.meta.eventId;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function formatServerSideTitle(ss: ServerSideInfo): string {
  return ss.provider ? `${ss.label} · ${ss.provider}` : ss.label;
}

export function formatServerSideEndpoint(ss: ServerSideInfo): string {
  return ss.endpoint ? `${ss.host}${ss.endpoint}` : ss.host;
}
