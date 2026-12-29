import type { DecodedEvent, Parameter, RawRequest } from "../../core/types";
import {
  detectGoogleTagGateway,
  toGatewayInfo,
} from "../../shared/detection/google-tag-gateway";
import {
  detectServerSide,
  toServerSideInfo,
} from "../../shared/detection/server-side";
import { makeParam, type MarketingParser } from "../types";

function safeUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function isGtmHost(host: string): boolean {
  const lower = host.toLowerCase();
  return lower === "googletagmanager.com" || lower.endsWith(".googletagmanager.com");
}

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

const GTM_PATHS = new Set(["/gtm.js", "/gtag/js", "/gtag/destination", "/ns.html"]);

const STANDARD_KEYS = new Set(["id", "l", "cx", "gtm_auth", "gtm_preview", "gtm_cookies_win"]);

export const GtmParser: MarketingParser = {
  id: "gtm",
  platform: "gtm",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    if (isGtmHost(url.hostname)) {
      const path = url.pathname.replace(/\/{2,}/g, "/");
      // Defer AW- destination loads to GoogleAdsParser.
      if (path === "/gtag/destination" && /^AW-/i.test(stringValue(request.queryParams.id))) {
        return false;
      }
      return GTM_PATHS.has(path) || path.startsWith("/debug");
    }
    const gtg = detectGoogleTagGateway(url);
    if (gtg && (gtg.kind === "gtm_loader" || gtg.kind === "gtag_loader")) {
      if (url.pathname.endsWith("/gtag/destination") && /^AW-/i.test(stringValue(request.queryParams.id))) {
        return false;
      }
      return true;
    }
    const ss = detectServerSide(url);
    if (ss && ss.platform === "gtm") {
      if (url.pathname.endsWith("/gtag/destination") && /^AW-/i.test(stringValue(request.queryParams.id))) {
        return false;
      }
      return true;
    }
    return false;
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const path = (url?.pathname ?? "").replace(/\/{2,}/g, "/");
    const q = request.queryParams;
    const tagId = stringValue(q.id);
    const gtg = url ? detectGoogleTagGateway(url) : null;
    const ss = url ? detectServerSide(url) : null;

    let eventName = "Tag Load";
    let protocol = "Google Tag (gtag.js)";
    if (path.startsWith("/_/service_worker/")) {
      eventName = "Service Worker";
      protocol = "Server-Side GTM (Rich Attribution)";
    } else if (path.endsWith("/gtm.js") || (ss?.isLoader && /^GTM-/i.test(tagId))) {
      eventName = "Container Load";
      protocol = ss ? "Server-Side GTM Loader" : "Google Tag Manager (gtm.js)";
    } else if (path.endsWith("/ns.html")) {
      eventName = "Noscript Frame";
      protocol = "Google Tag Manager (ns.html)";
    } else if (path.endsWith("/gtag/destination")) {
      eventName = "Destination Load";
      protocol = "Google Tag Destination";
    } else if (path.startsWith("/debug")) {
      eventName = "Debug";
      protocol = "Google Tag Assistant";
    }

    const standard: Parameter[] = [];
    const context: Parameter[] = [];

    for (const [key, rawValue] of Object.entries(q)) {
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      for (const value of values) {
        if (STANDARD_KEYS.has(key)) {
          standard.push(
            makeParam("gtm", key, value, "standard", key === "id" ? "id" : undefined)
          );
        } else {
          context.push(makeParam("gtm", key, value, "context"));
        }
      }
    }

    return {
      platform: "gtm",
      eventName,
      standardParameters: standard,
      customParameters: [],
      contextParameters: context,
      ...(gtg ? { gateway: toGatewayInfo(gtg) } : {}),
      ...(ss ? { serverSide: toServerSideInfo(ss) } : {}),
      meta: {
        projectId: tagId || undefined,
        protocol,
      },
    };
  },
};
