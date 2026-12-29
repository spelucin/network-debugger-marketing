import type { DecodedEvent, EcommerceData, Parameter, RawRequest } from "../../core/types";
import { isPlainObject, toNumber, tryJsonParse } from "../../core/url";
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

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

function base64Decode(input: string): string | undefined {
  try {
    // Support URL-safe base64 (- / _) and missing padding, then decode UTF-8.
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(
      normalized.length + ((4 - (normalized.length % 4)) % 4),
      "="
    );
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return undefined;
  }
}

function tryExtractJsonFromData(raw: string): unknown[] | undefined {
  const decoded = base64Decode(raw);
  if (!decoded) return undefined;
  const parsed = tryJsonParse(decoded);
  if (Array.isArray(parsed)) return parsed;
  if (isPlainObject(parsed)) return [parsed];
  return undefined;
}

function extractEventsFromRequest(
  request: RawRequest
): { event: Record<string, unknown>; eventName: string }[] {
  const q = request.queryParams;
  const results: { event: Record<string, unknown>; eventName: string }[] = [];

  // 1. Try URL query `data` param → base64 decode → JSON parse
  const dataParam = stringValue(q.data);
  if (dataParam) {
    const events = tryExtractJsonFromData(dataParam);
    if (events) {
      for (const ev of events) {
        if (isPlainObject(ev)) {
          results.push({
            event: ev as Record<string, unknown>,
            eventName: (ev.event as string) || "unknown",
          });
        }
      }
      if (results.length > 0) return results;
    }
  }

  // 2. Try POST body JSON with `data` field → base64 decode
  if (isPlainObject(request.body) && typeof request.body.data === "string") {
    const events = tryExtractJsonFromData(request.body.data);
    if (events) {
      for (const ev of events) {
        if (isPlainObject(ev)) {
          results.push({
            event: ev as Record<string, unknown>,
            eventName: (ev.event as string) || "unknown",
          });
        }
      }
      if (results.length > 0) return results;
    }
  }

  // 3. Try POST body as direct JSON array
  if (Array.isArray(request.body)) {
    for (const ev of request.body) {
      if (isPlainObject(ev)) {
        results.push({
          event: ev as Record<string, unknown>,
          eventName: (ev.event as string) || "unknown",
        });
      }
    }
    if (results.length > 0) return results;
  }

  // 4. Try URL-encoded form with `data` field (already in queryParams)
  // Covered by step 1 since queryParams parses URL-encoded bodies too.

  return results;
}

export const MixpanelParser: MarketingParser = {
  id: "mixpanel",
  platform: "mixpanel",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    const host = url.hostname.toLowerCase();
    if (
      host === "mixpanel.com" ||
      host.endsWith(".mixpanel.com") ||
      host === "mxpnl.com" ||
      host.endsWith(".mxpnl.com")
    ) {
      return true;
    }
    return detectServerSide(url, request.bodyText)?.platform === "mixpanel";
  },

  parse(request: RawRequest): DecodedEvent {
    const reqUrl = safeUrl(request.url);
    const reqHost = reqUrl?.hostname.toLowerCase() ?? "";
    if (
      reqHost === "mxpnl.com" ||
      reqHost.endsWith(".mxpnl.com") ||
      reqUrl?.pathname.endsWith(".js")
    ) {
      const context: Parameter[] = [];
      reqUrl?.searchParams.forEach((v, k) => {
        context.push(makeParam("mixpanel", k, v, "context"));
      });
      return {
        platform: "mixpanel",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          protocol: "Mixpanel SDK",
        },
      };
    }

    const extracted = extractEventsFromRequest(request);

    if (extracted.length === 0) {
      return {
        platform: "mixpanel",
        eventName: "unknown",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: {
          protocol: "Mixpanel",
        },
      };
    }

    // Parse the first event (Mixpanel batches; each batch is an array)
    const { event, eventName } = extracted[0]!;
    const props = isPlainObject(event.properties)
      ? (event.properties as Record<string, unknown>)
      : {};

    const token =
      typeof props.token === "string" ? props.token : undefined;

    const standard: Parameter[] = [
      makeParam("mixpanel", "event", eventName, "standard"),
    ];

    const context: Parameter[] = [];
    const custom: Parameter[] = [];

    // Well-known context fields
    const contextKeys = [
      "distinct_id",
      "device_id",
      "session_id",
      "time",
      "mp_lib",
      "mp_version",
      "initial_referrer",
      "referrer",
      "referring_domain",
      "screen_height",
      "screen_width",
      "browser",
      "browser_version",
      "os",
      "os_version",
    ];

    for (const key of contextKeys) {
      if (key in props) {
        context.push(makeParam("mixpanel", key, props[key], "context"));
      }
    }

    // Token → context
    if (token) {
      context.push(makeParam("mixpanel", "token", token, "context"));
    }

    // All other properties → custom params
    const skipKeys = new Set([...contextKeys, "token"]);
    for (const [key, value] of Object.entries(props)) {
      if (skipKeys.has(key)) continue;
      custom.push(makeParam("mixpanel", key, value, "custom"));
    }

    // Remaining top-level fields → context
    for (const [key, value] of Object.entries(event)) {
      if (key === "event" || key === "properties") continue;
      context.push(makeParam("mixpanel", key, value, "context"));
    }

    const isPurchase = /^(purchase|order completed|\$purchase|complete purchase)$/i.test(
      eventName
    );
    const revValue = toNumber(
      props.$revenue ?? props.revenue ?? props.value ?? props.total
    );
    const revCurrency =
      typeof props.currency === "string" && props.currency
        ? props.currency.toUpperCase()
        : undefined;
    const revTxId =
      typeof (props.transaction_id ?? props.order_id) === "string"
        ? String(props.transaction_id ?? props.order_id)
        : undefined;
    const ecommerce: EcommerceData | undefined =
      isPurchase || revValue !== undefined
        ? {
            items: [],
            value: revValue,
            currency: revCurrency,
            transaction_id: revTxId,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    const url = safeUrl(request.url);
    const ss = url ? detectServerSide(url, request.bodyText) : null;

    return {
      platform: "mixpanel",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(ss ? { serverSide: toServerSideInfo(ss) } : {}),
      meta: {
        token,
        projectId: token,
        measurementId: token,
        protocol: ss ? "Mixpanel First-Party Proxy" : "Mixpanel",
      },
    };
  },
};
