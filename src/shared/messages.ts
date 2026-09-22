import type {
  CaptureSettings,
  CaptureSnapshot,
  CaptureStats,
  MarketingRequest,
} from "../core/types";

/** A tracking call observed inside the page (main-world hooks). */
export interface MainWorldRequestPayload {
  kind: "fetch" | "xhr" | "beacon";
  method: string;
  url: string;
  bodyText?: string;
}

/** A resource load observed by the page-side PerformanceObserver. The type is
 * `PerformanceResourceTiming.initiatorType` (script, img, css, …), used by the
 * background to decide which loads are worth capturing as requests. */
export interface MainWorldResource {
  url: string;
  type?: string;
}

/** Messages sent from the side panel / options page / content scripts. */
export type PanelToBackgroundMessage =
  | { type: "get-snapshot" }
  | { type: "get-capture-stats"; tabId?: number }
  | { type: "clear-capture" }
  | { type: "mainworld-request"; payload: MainWorldRequestPayload }
  | { type: "mainworld-resources"; resources: MainWorldResource[] }
  | { type: "clear-tab"; tabId: number }
  | { type: "set-capture-enabled"; enabled: boolean }
  | { type: "set-record-scope"; thisTab: boolean; allTabs: boolean }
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