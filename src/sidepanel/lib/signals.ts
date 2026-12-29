import type {
  GatewayInfo,
  MarketingRequest,
  Platform,
  ServerSideInfo,
} from "../../core/types";
import { hasEcommerceContent, isPurchaseRequest } from "./ecommerce";

export type SignalFilter =
  | "all"
  | "purchase"
  | "ecommerce"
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

export function isServerSideRequest(request: MarketingRequest): boolean {
  return Boolean(getServerSideInfo(request));
}

export function isGatewayRequest(request: MarketingRequest): boolean {
  return Boolean(getGatewayInfo(request));
}

export function isEcommerceRequest(request: MarketingRequest): boolean {
  return (
    isPurchaseRequest(request) ||
    hasEcommerceContent(request.decoded?.ecommerce)
  );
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
