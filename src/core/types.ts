// Normalized internal model shared by parsers, background capture and UI.

export type Platform =
  | "ga4"
  | "universal_analytics"
  | "google_ads"
  | "meta"
  | "tiktok"
  | "clarity"
  | "amplitude"
  | "mixpanel"
  | "matomo"
  | "linkedin"
  | "reddit"
  | "pinterest"
  | "gtm"
  | "adobe"
  | "segment"
  | "bing"
  | "twitter"
  | "snapchat"
  | "youtube"
  | "heap"
  | "criteo"
  | "piwik"
  | "optimizely"
  | "hubspot"
  | "hotjar"
  | "openai_ads"
  | "unknown";

export const PLATFORMS: readonly Platform[] = [
  "ga4",
  "universal_analytics",
  "google_ads",
  "meta",
  "tiktok",
  "clarity",
  "amplitude",
  "mixpanel",
  "matomo",
  "linkedin",
  "reddit",
  "pinterest",
  "gtm",
  "adobe",
  "segment",
  "bing",
  "twitter",
  "snapchat",
  "youtube",
  "heap",
  "criteo",
  "piwik",
  "optimizely",
  "hubspot",
  "hotjar",
  "openai_ads",
  "unknown",
];

export interface PlatformInfo {
  id: Platform;
  label: string;
  shortLabel: string;
}

export const PLATFORM_INFO: Record<Platform, PlatformInfo> = {
  ga4: { id: "ga4", label: "Google Analytics 4", shortLabel: "GA4" },
  universal_analytics: {
    id: "universal_analytics",
    label: "Universal Analytics",
    shortLabel: "UA",
  },
  google_ads: { id: "google_ads", label: "Google Ads", shortLabel: "ADS" },
  meta: { id: "meta", label: "Meta", shortLabel: "META" },
  tiktok: { id: "tiktok", label: "TikTok", shortLabel: "TIKTOK" },
  clarity: { id: "clarity", label: "Microsoft Clarity", shortLabel: "CLARITY" },
  amplitude: { id: "amplitude", label: "Amplitude", shortLabel: "AMP" },
  mixpanel: { id: "mixpanel", label: "Mixpanel", shortLabel: "MIX" },
  matomo: { id: "matomo", label: "Matomo", shortLabel: "MATOMO" },
  linkedin: { id: "linkedin", label: "LinkedIn", shortLabel: "LI" },
  reddit: { id: "reddit", label: "Reddit", shortLabel: "REDDIT" },
  pinterest: { id: "pinterest", label: "Pinterest", shortLabel: "PIN" },
  gtm: { id: "gtm", label: "Google Tag Manager", shortLabel: "GTM" },
  adobe: { id: "adobe", label: "Adobe", shortLabel: "ADOBE" },
  segment: { id: "segment", label: "Segment", shortLabel: "SEGMENT" },
  bing: { id: "bing", label: "Bing", shortLabel: "BING" },
  twitter: { id: "twitter", label: "Twitter", shortLabel: "TWTR" },
  snapchat: { id: "snapchat", label: "Snapchat", shortLabel: "SNAP" },
  youtube: { id: "youtube", label: "YouTube", shortLabel: "YT" },
  heap: { id: "heap", label: "Heap", shortLabel: "HEAP" },
  criteo: { id: "criteo", label: "Criteo", shortLabel: "CRITEO" },
  piwik: { id: "piwik", label: "Piwik", shortLabel: "PIWIK" },
  optimizely: { id: "optimizely", label: "Optimizely", shortLabel: "OPT" },
  hubspot: { id: "hubspot", label: "HubSpot", shortLabel: "HUBSPOT" },
  hotjar: { id: "hotjar", label: "Hotjar", shortLabel: "HOTJAR" },
  openai_ads: { id: "openai_ads", label: "OpenAI Ads", shortLabel: "OPENAI" },
  unknown: { id: "unknown", label: "Unknown", shortLabel: "UNKNOWN" },
};

export type ParamCategory = "standard" | "custom" | "context" | "ecommerce";

export type ParameterType =
  | "string"
  | "number"
  | "boolean"
  | "json"
  | "currency"
  | "url"
  | "id"
  | "timestamp";

export interface Parameter {
  key: string;
  label: string;
  value: unknown;
  category: ParamCategory;
  description?: string;
  documentationUrl?: string;
  type?: ParameterType;
}

export interface EcommerceItem {
  item_id?: string;
  item_name?: string;
  price?: number;
  quantity?: number;
  brand?: string;
  category?: string;
  item_category2?: string;
  item_category3?: string;
  item_category4?: string;
  item_category5?: string;
  item_variant?: string;
  coupon?: string;
  discount?: number;
  affiliation?: string;
  item_list_id?: string;
  item_list_name?: string;
  location_id?: string;
  currency?: string;
  position?: number;
  /** Item-scoped custom parameters / custom dimensions (e.g. GA4 k0/v0). */
  custom?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EcommerceData {
  items: EcommerceItem[];
  value?: number;
  currency?: string;
  transaction_id?: string;
  shipping?: number;
  tax?: number;
  coupon?: string;
  affiliation?: string;
  /** True when the event represents a completed purchase / order conversion. */
  isPurchase?: boolean;
}

export interface RawRequest {
  id: string;
  tabId?: number;
  requestId: string;
  url: string;
  method: string;
  timestamp: number;
  queryParams: Record<string, string | string[]>;
  body?: unknown;
  bodyText?: string;
  headers?: Record<string, string>;
  sizeBytes?: number;
}

export interface PlatformMeta {
  /** GA4 measurement id, e.g. G-XXXXXXX */
  measurementId?: string;
  /** Google Ads conversion id, e.g. AW-123456789 */
  conversionId?: string;
  /** Meta / TikTok pixel id */
  pixelId?: string;
  /** Microsoft Clarity project id */
  projectId?: string;
  [key: string]: unknown;
}

/** Google Tag Gateway (first-party proxied Google tags) metadata. */
export interface GatewayInfo {
  kind: "google_tag_gateway";
  /** First-party host serving the gateway, e.g. "www.example.com". */
  host: string;
  /** Configured mount path, e.g. "/metrics" (or "/" if mounted at root). */
  pathPrefix: string;
}

export type ServerSideKind =
  | "sgtm"
  | "capi"
  | "capi_gateway"
  | "first_party_proxy";

export type ServerSideBadge = "sGTM" | "CAPI" | "MP" | "1P";

/** Browser-visible server-side endpoint / collector metadata. */
export interface ServerSideInfo {
  kind: ServerSideKind;
  /** Compact UI badge label. */
  badge: ServerSideBadge;
  /** Descriptive transport label, e.g. "Server-Side GTM", "Meta CAPI Gateway". */
  label: string;
  /** Receiving endpoint hostname (lowercased). */
  host: string;
  /** Endpoint path, e.g. "/g/collect" or "/v19.0/12345/events". */
  endpoint?: string;
  /** Managed sGTM host provider when identifiable ("Stape", "TAGGRS", "Addingwell", "Google Cloud"). */
  provider?: string;
}

export type GtmOriginMethod = "stack" | "sdk" | "parameter";

/** Metadata present when a request was triggered or sent via Google Tag Manager. */
export interface GtmOriginInfo {
  /** GTM web container ID when identifiable, e.g. "GTM-N7Q3XK4". */
  containerId?: string;
  /** How GTM origin was established. */
  method: GtmOriginMethod;
}

export type ConsentSignalStatus = "granted" | "denied" | "not_set";
export type ConsentOverallState = "granted" | "denied" | "partial" | "configured";

export interface ConsentSignalEntry {
  /** Canonical signal key, e.g. "ad_storage", "analytics_storage", "ad_user_data", "ad_personalization". */
  key: string;
  /** Human-readable label, e.g. "Ad Storage", "Analytics Storage". */
  label: string;
  status: ConsentSignalStatus;
  /** Whether this state came from a default command or a user consent update. */
  origin?: "default" | "updated";
  /** Decoded provenance description, e.g. "Denied by default", "Granted on update (was denied)". */
  detail?: string;
}

export interface ConsentRawInfo {
  gcs?: string;
  gcd?: string;
  dma?: boolean;
  dmaCps?: string;
  npa?: boolean;
  asc?: string;
  gdpr?: boolean;
  gdprConsent?: string;
  usPrivacy?: string;
  gpp?: string;
  gppSid?: string;
  ldu?: boolean;
}

export interface ConsentInfo {
  /** Protocol or mechanism name, e.g. "Google Consent Mode v2", "Microsoft UET Consent Mode". */
  protocol: string;
  /** Rollup state across active consent signals. */
  overall: ConsentOverallState;
  /** Ordered per-signal breakdown. */
  signals: ConsentSignalEntry[];
  /** True when a Google measurement hit fires while storage consent is denied (Advanced Consent Mode). */
  cookielessPing?: boolean;
  /** Raw parameter / framework attributes when present. */
  raw?: ConsentRawInfo;
}

export interface DecodedEvent {
  platform: Platform;
  eventName: string;
  standardParameters: Parameter[];
  customParameters: Parameter[];
  contextParameters: Parameter[];
  ecommerce?: EcommerceData;
  meta: PlatformMeta;
  /** Present when the request was served via first-party Google Tag Gateway. */
  gateway?: GatewayInfo;
  /** Present when the request targets a server-side tagging / CAPI / 1P proxy endpoint. */
  serverSide?: ServerSideInfo;
  /** Present when the request was triggered or sent via Google Tag Manager. */
  gtm?: GtmOriginInfo;
  /** Present when Consent Mode or privacy framework signals apply to the request. */
  consent?: ConsentInfo;
}

export interface MarketingRequest {
  id: string;
  tabId?: number;
  timestamp: number;
  platform: Platform;
  eventName?: string;
  method: string;
  url: string;
  queryParams: Record<string, string | string[]>;
  body?: unknown;
  bodyText?: string;
  headers?: Record<string, string>;
  decoded?: DecodedEvent;
  /** Present when the request was served via first-party Google Tag Gateway. */
  gateway?: GatewayInfo;
  /** Present when the request targets a server-side tagging / CAPI / 1P proxy endpoint. */
  serverSide?: ServerSideInfo;
  /** Present when the request was triggered or sent via Google Tag Manager. */
  gtm?: GtmOriginInfo;
  /** Present when Consent Mode or privacy framework signals apply to the request. */
  consent?: ConsentInfo;
  unknown: boolean;
  sizeBytes?: number;
}

/**
 * Network capture settings — modeled directly after Chrome DevTools' Network
 * panel so behavior is immediately familiar:
 *   - captureEnabled ("Record network log"): on by default. When paused,
 *     existing requests stay visible and new ones are ignored.
 *   - preserveLog ("Preserve log"): off by default. When off, reloading or
 *     navigating a tab clears only that tab's log; when on, requests are kept
 *     across navigations and reloads.
 *   - Logs are strictly per-tab: switching tabs never clears any tab's log.
 */
export interface CaptureSettings {
  captureEnabled: boolean;
  preserveLog: boolean;
  /** How the request list lays out captured traffic ("history" = chronological like DevTools). */
  listView: "history" | "grouped";
  retainLimit: number;
  theme: "system" | "light" | "dark";
}

export const DEFAULT_SETTINGS: CaptureSettings = {
  captureEnabled: true,
  preserveLog: false,
  listView: "history",
  retainLimit: 5000,
  theme: "system",
};

export interface CaptureSnapshot {
  requests: MarketingRequest[];
  settings: CaptureSettings;
  /** Id of the active tab in the focused window, tracked by the worker. */
  activeTabId?: number;
}

/** One platform observed on a tab, from URL classification and/or its SDK
 * loader script — even before (or without) any decoded beacon. */
export interface DetectedPlatform {
  platform: Platform;
  /** Beacon-classified request count since last reset. */
  hits: number;
  /** IDs lifted from loader scripts (GTM-…, G-…, AW-…, project ids). */
  scriptIds: string[];
}

/** Observation-plane throughput counters for one tab. */
export interface MatcherPerf {
  /** URLs classified since last reset (static assets skipped pre-count). */
  observed: number;
  /** Subset that matched a known tracker endpoint or SDK script. */
  matched: number;
  /** Mean classification time in milliseconds. */
  avgMs: number;
}

/** What the panel's detection row / status footer render. */
export interface CaptureStats {
  platforms: DetectedPlatform[];
  perf: MatcherPerf;
  /** Set when first-party Google Tag Gateway traffic is observed on the tab. */
  gateway?: GatewayInfo;
  /** Set when server-side tagging / CAPI / 1P proxy traffic is observed on the tab. */
  serverSide?: ServerSideInfo;
}

export const EMPTY_CAPTURE_STATS: CaptureStats = {
  platforms: [],
  perf: { observed: 0, matched: 0, avgMs: 0 },
};