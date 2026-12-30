// Isolated-world relay: forwards main-world capture events to the background
// worker. Kept separate from the MAIN-world script because only isolated
// content scripts can use chrome.runtime messaging.
import type {
  MainWorldConsentSignal,
  MainWorldGtmInitiator,
  MainWorldPageConsent,
} from "../shared/messages";

const TOKEN = "nd-mainworld";

function sanitizeGtm(raw: unknown): MainWorldGtmInitiator | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const obj = raw as { method?: unknown; containerId?: unknown };
  if (obj.method !== "stack" && obj.method !== "sdk") return undefined;
  const containerId =
    typeof obj.containerId === "string" && obj.containerId.length <= 32
      ? obj.containerId
      : undefined;
  return {
    method: obj.method,
    ...(containerId ? { containerId } : {}),
  };
}

function sanitizeSignalMap(
  raw: unknown
): Record<string, MainWorldConsentSignal> | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const out: Record<string, MainWorldConsentSignal> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 16);
  for (const [k, v] of entries) {
    if (typeof v !== "object" || v === null) continue;
    const sig = v as { status?: unknown; origin?: unknown };
    if (sig.status !== "granted" && sig.status !== "denied") continue;
    const origin = sig.origin === "default" ? "default" : "updated";
    out[k] = { status: sig.status, origin };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizePageConsent(raw: unknown): MainWorldPageConsent | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const obj = raw as { google?: unknown; clarity?: unknown; bing?: unknown };
  const google = sanitizeSignalMap(obj.google);
  const clarity = sanitizeSignalMap(obj.clarity);
  const bing = sanitizeSignalMap(obj.bing);
  if (!google && !clarity && !bing) return undefined;
  return {
    ...(google ? { google } : {}),
    ...(clarity ? { clarity } : {}),
    ...(bing ? { bing } : {}),
  };
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data as
    | {
        source?: string;
        kind?: string;
        method?: string;
        url?: string;
        bodyText?: string;
        resources?: unknown;
        gtm?: unknown;
        pageConsent?: unknown;
      }
    | undefined;
  if (!data || data.source !== TOKEN) return;

  if (data.kind === "resources" && Array.isArray(data.resources)) {
    const resources = (
      data.resources as Array<{ url?: unknown; type?: unknown; gtm?: unknown }>
    )
      .filter((r): r is { url: string; type?: unknown; gtm?: unknown } => typeof r?.url === "string")
      .map((r) => {
        const gtm = sanitizeGtm(r.gtm);
        return {
          url: r.url,
          ...(typeof r.type === "string" && r.type ? { type: r.type } : {}),
          ...(gtm ? { gtm } : {}),
        };
      })
      .slice(0, 500);
    if (resources.length === 0) return;
    void chrome.runtime
      .sendMessage({ type: "mainworld-resources", resources })
      .catch(() => undefined);
    return;
  }

  if (data.kind === "initiator" && typeof data.url === "string") {
    const gtm = sanitizeGtm(data.gtm);
    if (!gtm) return;
    void chrome.runtime
      .sendMessage({ type: "mainworld-initiator", url: data.url, gtm })
      .catch(() => undefined);
    return;
  }

  if (data.kind === "consent") {
    const pageConsent = sanitizePageConsent(data.pageConsent);
    if (!pageConsent) return;
    void chrome.runtime
      .sendMessage({ type: "mainworld-consent", pageConsent })
      .catch(() => undefined);
    return;
  }

  const gtm = sanitizeGtm(data.gtm);
  const pageConsent = sanitizePageConsent(data.pageConsent);
  void chrome.runtime
    .sendMessage({
      type: "mainworld-request",
      payload: {
        kind:
          data.kind === "xhr" ? "xhr" : data.kind === "beacon" ? "beacon" : "fetch",
        method: typeof data.method === "string" ? data.method : "GET",
        url: String(data.url ?? ""),
        bodyText: typeof data.bodyText === "string" ? data.bodyText : undefined,
        ...(gtm ? { gtm } : {}),
        ...(pageConsent ? { pageConsent } : {}),
      },
    })
    .catch(() => undefined);
});
