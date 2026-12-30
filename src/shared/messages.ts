import type {
  CaptureSettings,
  CaptureSnapshot,
  CaptureStats,
  MarketingRequest,
} from "../core/types";

/** GTM initiator detected inside the page's MAIN world via JS call stack. */
export interface MainWorldGtmInitiator {
  method: "stack" | "sdk";
  containerId?: string;
}

/** Single signal entry observed from an in-page consent API call. */
export interface MainWorldConsentSignal {
  status: "granted" | "denied";
  origin: "default" | "updated";
}

/** Per-vendor consent states observed inside the page's MAIN world. */
export interface MainWorldPageConsent {
  google?: Record<string, MainWorldConsentSignal>;
  clarity?: Record<string, MainWorldConsentSignal>;
  bing?: Record<string, MainWorldConsentSignal>;
}

/** A tracking call observed inside the page (main-world hooks). */
export interface MainWorldRequestPayload {
  kind: "fetch" | "xhr" | "beacon";
  method: string;
  url: string;
  bodyText?: string;
  gtm?: MainWorldGtmInitiator;
  pageConsent?: MainWorldPageConsent;
}

/** A resource load observed by the page-side PerformanceObserver. The type is
 * `PerformanceResourceTiming.initiatorType` (script, img, css, …), used by the
 * background to decide which loads are worth capturing as requests. */
export interface MainWorldResource {
  url: string;
  type?: string;
  gtm?: MainWorldGtmInitiator;
}

/** Messages sent from the side panel / options page / content scripts. */
export type PanelToBackgroundMessage =
  | { type: "get-snapshot" }
  | { type: "get-capture-stats"; tabId?: number }
  | { type: "clear-capture" }
  | { type: "mainworld-request"; payload: MainWorldRequestPayload }
  | { type: "mainworld-resources"; resources: MainWorldResource[] }
  | { type: "mainworld-initiator"; url: string; gtm: MainWorldGtmInitiator }
  | { type: "mainworld-consent"; pageConsent: MainWorldPageConsent }
  | { type: "clear-tab"; tabId: number }
  | { type: "set-capture-enabled"; enabled: boolean }
  | { type: "set-preserve-log"; preserveLog: boolean }
  | { type: "set-settings"; settings: Partial<CaptureSettings> };

export type BackgroundResponse =
  | { ok: true; snapshot: CaptureSnapshot; activeTabId?: number }
  | { ok: true; requests: MarketingRequest[] }
  | { ok: true; settings: CaptureSettings }
  | { ok: true; stats: CaptureStats }
  | { ok: false; error: string };

export const STORAGE_KEYS = {
  requests: "nd.requests",
  settings: "nd.settings",
  activeTab: "nd.activeTab",
} as const;