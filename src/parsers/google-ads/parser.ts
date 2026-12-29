import type {
  DecodedEvent,
  EcommerceData,
  Parameter,
  RawRequest,
} from "../../core/types";
import { isPlainObject, safeDecode, tryJsonParse } from "../../core/url";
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

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function isAdsHost(host: string): boolean {
  return (
    hostMatches(host, "doubleclick.net") ||
    hostMatches(host, "googleadservices.com") ||
    hostMatches(host, "adservice.google.com") ||
    hostMatches(host, "googlesyndication.com") ||
    hostMatches(host, "adtrafficquality.google") ||
    hostMatches(host, "google.com")
  );
}

/** Hosts that exist solely for ads measurement/infrastructure: any path on
 * them is an ads signal. Generic doubleclick.net still requires /pagead/ —
 * it also serves creatives — and google.com keeps the same restriction. */
function isAdsAnyPathHost(host: string): boolean {
  return (
    hostMatches(host, "googleadservices.com") ||
    hostMatches(host, "googlesyndication.com") ||
    hostMatches(host, "adtrafficquality.google") ||
    host === "adservice.google.com" ||
    host === "cm.g.doubleclick.net" ||
    host === "googleads.g.doubleclick.net"
  );
}

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

const CONTEXT_KEYS = new Set([
  "aw_id", "aw_c", "aw_f", "aw_rem", "are", "cnv", "aw", "data",
  "gclid", "gclsrc", "wbraid", "gbraid", "dclid", "dclsrc",
  "type", "u", "w", "t", "l", "c", "o", "e", "sf", "em", "fb", "ln",
  "google_cver", "rd", "url", "gdpr", "gdpr_consent", "cu",
]);

export const GoogleAdsParser: MarketingParser = {
  id: "google_ads",
  platform: "google_ads",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    if (isAdsAnyPathHost(url.hostname)) return true;
    if (isAdsHost(url.hostname) && url.pathname.startsWith("/pagead/")) {
      return true;
    }
    // Campaign Manager measurement, consent-mode collect (/ccm/), and
    // Floodlight activity pings.
    if (
      url.hostname === "ad.doubleclick.net" &&
      (url.pathname.startsWith("/cm/") ||
        url.pathname.startsWith("/ccm/") ||
        url.pathname.startsWith("/ddm/activity") ||
        url.pathname.startsWith("/activity"))
    ) {
      return true;
    }
    if (
      url.hostname === "fls.doubleclick.net" &&
      url.pathname.includes("/activity")
    ) {
      return true;
    }
    if (
      (url.hostname === "googletagmanager.com" ||
        url.hostname.endsWith(".googletagmanager.com")) &&
      url.pathname === "/gtag/destination" &&
      /^AW-/i.test(stringValue(request.queryParams.id))
    ) {
      return true;
    }
    if (detectServerSide(url)?.platform === "google_ads") {
      return true;
    }
    return detectGoogleTagGateway(url)?.kind === "ads_collect";
  },

  parse(request: RawRequest): DecodedEvent {
    const q = request.queryParams;
    const url = safeUrl(request.url);
    const path = url?.pathname ?? "";

    let eventName: string;
    if (path.endsWith(".js")) eventName = "SDK Load";
    else if (path.includes("viewthroughconversion")) eventName = "viewthrough_conversion";
    else if (path.includes("remarketing")) eventName = "remarketing";
    else if (path.includes("interaction")) eventName = "conversion_linker";
    else if (path.includes("landing")) eventName = "landing";
    else if (path.includes("/ccm/")) eventName = "consent_collect";
    else if (path === "/gtag/destination") eventName = "conversion";
    else if (/\/pixel(\/|$)/.test(path))
      eventName = path.endsWith("/attr") ? "pixel_attr" : "pixel";
    else if (path.startsWith("/btr/")) eventName = "btr";
    else if (path.includes("activeview")) eventName = "active_view";
    // Google's standard logging endpoints (gen_204 / generate_204).
    else if (path.includes("gen_204") || path.endsWith("/generate_204"))
      eventName = "log";
    else if (path.includes("report-shared-storage")) eventName = "shared_storage_report";
    else if (path.includes("getconfig")) eventName = "config";
    else eventName = stringValue(q.type) || "conversion";

    // Conversion ID may come from aw_id, the data JSON, or the gtag destination id.
    let conversionId = stringValue(q.aw_id);
    const dataRaw = stringValue(q.data);
    const dataJson = tryJsonParse(safeDecode(dataRaw));
    if (!conversionId && isPlainObject(dataJson)) {
      const aw = dataJson.aw;
      if (typeof aw === "string") conversionId = aw;
    }
    if (!conversionId && /^AW-/i.test(stringValue(q.id))) {
      conversionId = stringValue(q.id);
    }
    if (!conversionId && isPlainObject(dataJson)) {
      const aw = dataJson.aw_id;
      if (typeof aw === "string") conversionId = aw;
    }
    if (!conversionId) {
      const pathMatch = path.match(/\/(?:viewthroughconversion|conversion)\/(\d+)/);
      if (pathMatch?.[1]) conversionId = pathMatch[1];
    }

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    for (const [key, rawValue] of Object.entries(q)) {
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      for (const value of values) {
        const param = makeParam(
          "google_ads",
          key,
          CONTEXT_KEYS.has(key) ? decodeMaybeJson(value) : value,
          CONTEXT_KEYS.has(key) ? "context" : "standard",
          key === "cv" ? "number" : undefined
        );
        if (CONTEXT_KEYS.has(key)) context.push(param);
        else if (key === "data") context.push(param);
        else standard.push(param);
      }
    }

    // Surface the parsed data payload keys as extra standard params so the
    // conversion metadata is not buried in a JSON blob.
    if (isPlainObject(dataJson)) {
      for (const [key, value] of Object.entries(dataJson)) {
        if (key === "aw" || key === "aw_id") continue;
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
          standard.push(makeParam("google_ads", `data.${key}`, value, "standard"));
        }
      }
    }

    const valueRaw = stringValue(q.value) || stringValue(q.cv);
    const value =
      valueRaw !== "" && Number.isFinite(Number(valueRaw)) ? Number(valueRaw) : undefined;
    const currencyRaw = stringValue(q.currency_code);
    const currency =
      currencyRaw !== "" ? currencyRaw.toUpperCase() : undefined;
    const txId =
      stringValue(q.oid) ||
      stringValue(q.transaction_id) ||
      (isPlainObject(dataJson) && typeof dataJson.oid === "string" ? dataJson.oid : "") ||
      undefined;
    const isPurchase =
      eventName === "conversion" && (value !== undefined || txId !== undefined);
    const ecommerce: EcommerceData | undefined =
      value !== undefined || txId !== undefined
        ? {
            items: [],
            value,
            currency,
            transaction_id: txId,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    const gtg = url ? detectGoogleTagGateway(url) : null;
    const ss = url ? detectServerSide(url) : null;

    return {
      platform: "google_ads",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(gtg ? { gateway: toGatewayInfo(gtg) } : {}),
      ...(ss ? { serverSide: toServerSideInfo(ss) } : {}),
      meta: {
        conversionId,
        type: eventName,
        value,
        currency,
        url: request.url,
        dataPayload: dataJson,
      },
    };
  },
};

function decodeMaybeJson(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed.startsWith("{")) {
    const parsed = tryJsonParse(trimmed);
    if (parsed !== undefined) return parsed;
  }
  return value;
}