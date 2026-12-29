import type {
  DecodedEvent,
  EcommerceData,
  EcommerceItem,
  Parameter,
  RawRequest,
} from "../../core/types";
import {
  isPlainObject,
  splitBracketKey,
  toNumber,
  tryJsonParse,
} from "../../core/url";
import { getDefinition } from "../../definitions";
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

function isOpenAiAdsHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    hostMatches(lower, "bzr.openai.com") ||
    hostMatches(lower, "bzrcdn.openai.com")
  );
}

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

/**
 * OpenAI Ads `amount` is an integer in the currency's ISO 4217 minor unit
 * (e.g. 12999 = $129.99 USD; 1500 = ¥1,500 JPY; 12500 = 12.500 KWD).
 */
export function minorUnitsToMajor(amount: number, currency?: string): number {
  let digits = 2;
  if (currency) {
    try {
      const opts = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currency.toUpperCase(),
      }).resolvedOptions();
      if (typeof opts.maximumFractionDigits === "number") {
        digits = opts.maximumFractionDigits;
      }
    } catch {
      digits = 2;
    }
  }
  const factor = 10 ** digits;
  return Math.round((amount / factor) * factor) / factor;
}

function extractItems(rawContents: unknown, currency?: string): EcommerceItem[] {
  const parsed =
    typeof rawContents === "string" ? tryJsonParse(rawContents) : rawContents;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isPlainObject).map((entry) => {
    const item: EcommerceItem = {};
    for (const [k, v] of Object.entries(entry)) {
      if (k === "id" || k === "content_id" || k === "item_id") {
        item.item_id = String(v);
      } else if (k === "name" || k === "content_name" || k === "item_name") {
        item.item_name = String(v);
      } else if (k === "content_type" || k === "category") {
        item.category = String(v);
      } else if (k === "brand") {
        item.brand = String(v);
      } else if (k === "quantity") {
        item.quantity = toNumber(v);
      } else if (k === "price" || k === "item_price") {
        item.price = toNumber(v);
      } else if (k === "amount") {
        const amt = toNumber(v);
        if (amt !== undefined && item.price === undefined) {
          item.price = minorUnitsToMajor(amt, currency);
        }
      } else {
        item[k] = v;
      }
    }
    return item;
  });
}

const CONTEXT_TOP_KEYS = new Set([
  "pid",
  "pixelId",
  "pixel_id",
  "event_id",
  "event_time",
  "timestamp",
  "ts",
  "action_source",
  "oppref",
  "__oppref",
  "obref",
  "__obref",
  "validate_only",
  "url",
  "dl",
  "referrer",
  "rl",
  "v",
  "sdk_version",
]);

export const OpenAiAdsParser: MarketingParser = {
  id: "openai_ads",
  platform: "openai_ads",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    return isOpenAiAdsHost(url.hostname);
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const host = url?.hostname.toLowerCase() ?? "";
    const path = url?.pathname ?? "";
    const q = request.queryParams;

    // 1. SDK loader & pixel config requests on bzrcdn.openai.com (or /v1/pixel.js)
    const isJsLoader =
      /\.js$/i.test(path) ||
      (hostMatches(host, "bzrcdn.openai.com") &&
        !path.includes("/events") &&
        !path.includes("/config") &&
        !path.endsWith(".json"));
    if (isJsLoader) {
      const pid = stringValue(q.pid) || stringValue(q.id) || undefined;
      const context: Parameter[] = [];
      for (const [k, rawVal] of Object.entries(q)) {
        const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
        for (const v of vals) context.push(makeParam("openai_ads", k, v, "context"));
      }
      return {
        platform: "openai_ads",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          pixelId: pid,
          protocol: "OpenAI Ads SDK (oaiq)",
        },
      };
    }

    if (
      hostMatches(host, "bzrcdn.openai.com") &&
      (path.includes("/config") || path.endsWith(".json"))
    ) {
      const pid =
        stringValue(q.pid) ||
        path.match(/\/(?:pixels|config)\/([^/?#.]+)/i)?.[1] ||
        undefined;
      return {
        platform: "openai_ads",
        eventName: "config",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: {
          pixelId: pid,
          protocol: "OpenAI Ads Pixel Config",
        },
      };
    }

    // 2. Event ingestion:
    //    - Browser SDK POST / GET image fallback: bzr.openai.com/v1/sdk/events
    //    - Server-side Conversions API (CAPI):    bzr.openai.com/v1/events?pid=...
    const rawBody = isPlainObject(request.body)
      ? request.body
      : typeof request.bodyText === "string"
        ? (tryJsonParse(request.bodyText) as Record<string, unknown> | undefined)
        : undefined;
    const envelope = isPlainObject(rawBody) ? rawBody : {};
    const isCapiBatch = Array.isArray(envelope.events);
    const firstEvent = Array.isArray(envelope.events)
      ? envelope.events.find(isPlainObject) ?? {}
      : envelope;

    // Collect bracketed query params (`data[type]=contents`, `user[em]=...`)
    // alongside JSON `data` / `custom_data` and `user` / `user_data`.
    const dataObj: Record<string, unknown> = {};
    const userObj: Record<string, unknown> = {};

    const bodyData = isPlainObject(firstEvent.data)
      ? firstEvent.data
      : isPlainObject(firstEvent.custom_data)
        ? firstEvent.custom_data
        : undefined;
    if (bodyData) Object.assign(dataObj, bodyData);

    const bodyUser = isPlainObject(firstEvent.user)
      ? firstEvent.user
      : isPlainObject(firstEvent.user_data)
        ? firstEvent.user_data
        : undefined;
    if (bodyUser) Object.assign(userObj, bodyUser);

    const topContextFromQuery: Array<[string, string]> = [];
    for (const [key, rawVal] of Object.entries(q)) {
      const values = Array.isArray(rawVal) ? rawVal : [rawVal];
      const val = values[0] ?? "";
      const { base, subKey } = splitBracketKey(key);
      if ((base === "data" || base === "custom_data") && subKey) {
        dataObj[subKey] = val;
      } else if ((base === "user" || base === "user_data") && subKey) {
        userObj[subKey] = val;
      } else if (key !== "event" && key !== "event_name" && key !== "ev") {
        for (const v of values) topContextFromQuery.push([key, v]);
      }
    }

    const pixelId =
      stringValue(q.pid) ||
      (typeof firstEvent.pid === "string" && firstEvent.pid) ||
      (typeof firstEvent.pixelId === "string" && firstEvent.pixelId) ||
      (typeof firstEvent.pixel_id === "string" && firstEvent.pixel_id) ||
      (typeof envelope.pid === "string" && envelope.pid) ||
      (typeof envelope.pixelId === "string" && envelope.pixelId) ||
      undefined;

    const rawEventName =
      (typeof firstEvent.event_name === "string" && firstEvent.event_name) ||
      (typeof firstEvent.event === "string" && firstEvent.event) ||
      stringValue(q.event_name) ||
      stringValue(q.event) ||
      stringValue(q.ev) ||
      "unknown";

    const customEventName =
      typeof dataObj.custom_event_name === "string" && dataObj.custom_event_name
        ? dataObj.custom_event_name
        : typeof firstEvent.custom_event_name === "string" && firstEvent.custom_event_name
          ? firstEvent.custom_event_name
          : "";

    const eventName =
      rawEventName.toLowerCase() === "custom" && customEventName
        ? customEventName
        : rawEventName;

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    const currencyRaw = dataObj.currency ?? firstEvent.currency;
    const currency =
      typeof currencyRaw === "string" && currencyRaw
        ? currencyRaw.toUpperCase()
        : undefined;

    let contentsRaw: unknown = dataObj.contents ?? firstEvent.contents;
    if (typeof contentsRaw === "string") {
      contentsRaw = tryJsonParse(contentsRaw) ?? contentsRaw;
    }

    for (const [key, val] of Object.entries(dataObj)) {
      if (val === undefined || val === "") continue;
      if (key === "contents") {
        standard.push(makeParam("openai_ads", "contents", contentsRaw, "ecommerce", "json"));
        continue;
      }
      const parsedVal =
        key === "amount" || key === "value" ? (toNumber(val) ?? val) : val;
      const def = getDefinition("openai_ads", key);
      if (def) {
        standard.push(makeParam("openai_ads", key, parsedVal, def.category));
      } else {
        custom.push(makeParam("openai_ads", key, parsedVal, "custom"));
      }
    }

    // Also inspect top-level event keys not inside `data` / `user`.
    const SKIP_EVENT_KEYS = new Set([
      "event",
      "event_name",
      "data",
      "custom_data",
      "user",
      "user_data",
      "options",
    ]);
    if (isPlainObject(firstEvent.options)) {
      for (const [k, v] of Object.entries(firstEvent.options)) {
        if (v !== undefined) context.push(makeParam("openai_ads", k, v, "context"));
      }
    }
    for (const [key, val] of Object.entries(firstEvent)) {
      if (SKIP_EVENT_KEYS.has(key) || val === undefined || val === "") continue;
      if (key in dataObj) continue;
      if (CONTEXT_TOP_KEYS.has(key)) {
        context.push(makeParam("openai_ads", key, val, "context"));
      } else {
        const def = getDefinition("openai_ads", key);
        if (def && def.category !== "context") {
          standard.push(makeParam("openai_ads", key, val, def.category));
        } else if (def) {
          context.push(makeParam("openai_ads", key, val, "context"));
        } else {
          custom.push(makeParam("openai_ads", key, val, "custom"));
        }
      }
    }

    if (envelope.validate_only !== undefined && firstEvent !== envelope) {
      context.push(
        makeParam("openai_ads", "validate_only", Boolean(envelope.validate_only), "context", "boolean")
      );
    }

    for (const [key, val] of Object.entries(userObj)) {
      if (val === undefined || val === "") continue;
      context.push(makeParam("openai_ads", `user[${key}]`, val, "context"));
    }

    const seenContextKeys = new Set(context.map((p) => p.key));
    for (const [k, v] of topContextFromQuery) {
      if (seenContextKeys.has(k)) continue;
      context.push(makeParam("openai_ads", k, v, "context"));
    }

    // Ecommerce extraction (converting minor-unit integer `amount` to major units).
    const items = extractItems(contentsRaw, currency);
    const amountMinor = toNumber(dataObj.amount ?? firstEvent.amount);
    const directValue = toNumber(dataObj.value ?? firstEvent.value);
    const value =
      amountMinor !== undefined
        ? minorUnitsToMajor(amountMinor, currency)
        : directValue;

    const eventId =
      (typeof firstEvent.event_id === "string" && firstEvent.event_id) ||
      (isPlainObject(firstEvent.options) && typeof firstEvent.options.event_id === "string"
        ? firstEvent.options.event_id
        : "") ||
      stringValue(q.event_id) ||
      undefined;

    const orderIdRaw =
      dataObj.order_id ??
      dataObj.transaction_id ??
      firstEvent.order_id ??
      firstEvent.transaction_id;
    const transactionId =
      typeof orderIdRaw === "string" && orderIdRaw
        ? orderIdRaw
        : rawEventName === "order_created"
          ? eventId
          : undefined;

    const isPurchase = rawEventName === "order_created";

    const ecommerce: EcommerceData | undefined =
      isPurchase || items.length > 0 || value !== undefined || transactionId !== undefined
        ? {
            items,
            value,
            currency,
            transaction_id: transactionId,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    const isCapiEndpoint = path === "/v1/events" || path === "/v1/events/" || isCapiBatch;

    return {
      platform: "openai_ads",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(isCapiEndpoint
        ? {
            serverSide: {
              kind: "capi" as const,
              badge: "CAPI" as const,
              label: "OpenAI Ads Conversions API",
              host: host || "bzr.openai.com",
              endpoint: path || "/v1/events",
            },
          }
        : {}),
      meta: {
        pixelId,
        eventId,
        protocol: isCapiEndpoint
          ? "OpenAI Ads Conversions API"
          : "OpenAI Ads Pixel (oaiq)",
      },
    };
  },
};
