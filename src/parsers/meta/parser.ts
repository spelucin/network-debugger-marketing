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

function isFacebookHost(host: string): boolean {
  return (
    host === "facebook.com" ||
    host.endsWith(".facebook.com") ||
    host === "facebook.net" ||
    host.endsWith(".facebook.net")
  );
}

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

const TRANSPORT_KEYS = new Set([
  "id", "ev", "dl", "rl", "ts", "sw", "sh", "v", "r", "a", "eid", "ec",
  "tt", "dbg", "if", "o", "fb", "tid", "_fbp", "_fbc", "tp", "dc", "nm",
  "dd", "hd", "sc", "sq", "sr", "ss", "v_", "w", "th", "to", "gc",
]);

/** Decode `contents`/`content_ids` into ecommerce items. */
function itemsFromContents(value: unknown): EcommerceItem[] {
  if (Array.isArray(value)) {
    return value
      .filter(isPlainObject)
      .map((entry) => {
        const item: EcommerceItem = {};
        for (const [k, v] of Object.entries(entry)) {
          if (k === "id" || k === "content_id") item.item_id = String(v);
          else if (k === "name" || k === "content_name") item.item_name = String(v);
          else if (k === "quantity") item.quantity = toNumber(v);
          else if (k === "item_price" || k === "price") item.price = toNumber(v);
          else if (k === "category") item.category = String(v);
          else item[k] = v;
        }
        return item;
      });
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return itemsFromContents(parsed);
    } catch {
      // not JSON — treat as a comma-separated list of content ids
    }
    const ids = value
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length > 0) return ids.map((id) => ({ item_id: id }));
  }
  return [];
}

export const MetaParser: MarketingParser = {
  id: "meta",
  platform: "meta",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    const path = url.pathname;
    if (isFacebookHost(url.hostname)) {
      // The pixel fires both /tr and /tr/ (and /tr?…, whose pathname is /tr) —
      // requiring the trailing slash missed most real traffic.
      if (path === "/tr" || path === "/tr/") return true;
      // Pixel/SDK lifecycle loads on connect.facebook.net, which the resource
      // feed now delivers as captured requests.
      if (/\/signals\/config\/\d+/i.test(path)) return true;
      if (/\/signals\/plugins\/(?:inferredEvents|identity)\.js/i.test(path)) return true;
      if (/\/fbevents\.js$/i.test(path)) return true;
    }
    if (url.hostname === "graph.facebook.com" && /^\/(?:v\d+\.\d+\/)?\d+\/events/.test(url.pathname)) {
      return true;
    }
    if (detectServerSide(url, request.bodyText)?.platform === "meta") {
      return true;
    }
    return false;
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    // --- SDK / loader lifecycle loads (resource feed captures) ---------------
    // Loader scripts and pixel config calls carry no event payload, so they
    // decode to their own row kinds instead of "/tr" style events.
    if (url) {
      if (/\/signals\/config\/\d+/i.test(url.pathname)) {
        return parseConfig(url);
      }
      if (/\/signals\/plugins\/inferredEvents\.js/i.test(url.pathname)) {
        return parseScriptLoad(url, "inferredEvents");
      }
      if (/\/signals\/plugins\/identity\.js/i.test(url.pathname)) {
        return parseScriptLoad(url, "identity");
      }
      if (/\/fbevents\.js$/i.test(url.pathname)) {
        return parseScriptLoad(url, "sdk");
      }
    }
    // fbevents sends most pixel params as a form-encoded POST body; the
    // query string carries only a subset. Merge both — query wins.
    const bodyParams =
      isPlainObject(request.body) && !Array.isArray(request.body)
        ? (request.body as Record<string, string | string[]>)
        : {};
    const q: Record<string, string | string[]> = { ...bodyParams, ...request.queryParams };

    const ss = url ? detectServerSide(url, request.bodyText) : null;
    const serverSide = ss ? toServerSideInfo(ss) : undefined;

    // --- Server-side Conversions API / CAPIG JSON (/events) ------------------
    const trimmedPath = url?.pathname.replace(/\/+$/, "") ?? "";
    if (
      url?.hostname === "graph.facebook.com" ||
      (ss?.kind === "capi_gateway" && trimmedPath !== "/tr")
    ) {
      return parseServerSide(request, serverSide);
    }

    const pixelId = stringValue(q.id);
    const eventName = stringValue(q.ev) || "unknown";

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];
    let contents: unknown;

    for (const [key, rawValue] of Object.entries(q)) {
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      for (const value of values) {
        const { base, subKey } = splitBracketKey(key);
        if (base === "cd" && subKey) {
          const def = getDefinition("meta", key);
          const category = def?.category ?? "custom";
          const isEcommerce = def?.category === "ecommerce";
          const val = subKey === "contents" ? (tryJsonParse(value) ?? value) : value;
          if (subKey === "contents") contents = val;
          if (isEcommerce) standard.push(makeParam("meta", key, val, "ecommerce"));
          else if (category === "standard") standard.push(makeParam("meta", key, val, "standard"));
          else custom.push(makeParam("meta", key, val, "custom"));
          continue;
        }
        if (base === "ud" && subKey) {
          context.push(makeParam("meta", key, value, "context"));
          continue;
        }
        if (TRANSPORT_KEYS.has(base)) {
          context.push(makeParam("meta", key, value, "context"));
          continue;
        }
        custom.push(makeParam("meta", key, value, "custom"));
      }
    }

    // Ecommerce summary from standard/custom data.
    const dataMap = new Map<string, unknown>();
    for (const p of [...standard, ...custom]) {
      const { subKey } = splitBracketKey(p.key);
      dataMap.set(subKey ?? p.key, p.value);
    }
    let items = itemsFromContents(contents);
    if (items.length === 0) {
      const ids = dataMap.get("content_ids") ?? dataMap.get("content_id");
      items = itemsFromContents(ids);
    }

    const value = toNumber(dataMap.get("value"));
    const currency = dataMap.get("currency");
    const orderId = dataMap.get("order_id");
    const isPurchase = eventName.toLowerCase() === "purchase";
    const ecommerce: EcommerceData | undefined =
      isPurchase || items.length > 0 || value !== undefined || typeof orderId === "string"
        ? {
            items,
            value,
            currency: typeof currency === "string" ? currency.toUpperCase() : undefined,
            transaction_id: typeof orderId === "string" ? orderId : undefined,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    return {
      platform: "meta",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(serverSide ? { serverSide } : {}),
      meta: {
        pixelId,
        version: stringValue(q.v),
        eventId: stringValue(q.eid),
        documentLocation: stringValue(q.dl),
        protocol: serverSide ? serverSide.label : "Meta Pixel /tr",
      },
    };
  },
};

/** Meta Pixel SDK: `connect.facebook.net/signals/config/<pixelId>`. */
function parseConfig(url: URL): DecodedEvent {
  const pixelMatch = url.pathname.match(/\/signals\/config\/(\d+)/i);
  const q = url.searchParams;

  const context: Parameter[] = [];
  for (const key of ["r", "domain", "v"]) {
    const value = q.get(key);
    if (value) context.push(makeParam("meta", key, value, "context"));
  }

  return {
    platform: "meta",
    eventName: "config",
    standardParameters: [],
    customParameters: [],
    contextParameters: context,
    meta: {
      pixelId: pixelMatch?.[1],
      version: stringValue(q.get("v") ?? undefined),
      protocol: "Meta Pixel SDK config",
    },
  };
}

/** Loader scripts bundled with the SDK (fbevents.js, plugin JS). */
function parseScriptLoad(url: URL, kind: "sdk" | "inferredEvents" | "identity"): DecodedEvent {
  const EVENT_NAMES: Record<typeof kind, string> = {
    sdk: "SDK Load",
    inferredEvents: "inferred events",
    identity: "identity",
  };
  const PROTOCOLS: Record<typeof kind, string> = {
    sdk: "Meta Pixel SDK loader (fbevents.js)",
    inferredEvents: "Meta Pixel plugin (inferred events)",
    identity: "Meta Pixel plugin (identity)",
  };

  const v = url.searchParams.get("v");
  const context: Parameter[] = [];
  if (v) context.push(makeParam("meta", "v", v, "context"));

  return {
    platform: "meta",
    eventName: EVENT_NAMES[kind],
    standardParameters: [],
    customParameters: [],
    contextParameters: context,
    meta: {
      version: v ?? undefined,
      protocol: PROTOCOLS[kind],
    },
  };
}

function parseServerSide(
  request: RawRequest,
  serverSide?: DecodedEvent["serverSide"]
): DecodedEvent {
  const rawBody = isPlainObject(request.body)
    ? request.body
    : typeof request.bodyText === "string"
      ? tryJsonParse(request.bodyText)
      : undefined;
  const body = isPlainObject(rawBody) ? rawBody : {};
  const eventList = Array.isArray(body.data) ? body.data : [];
  const first = isPlainObject(eventList[0]) ? eventList[0] : {};
  const url = safeUrl(request.url);
  const pixelMatch = url?.pathname.match(/\/(\d+)\/events(?:\/|$)/);

  const eventName = typeof first.event_name === "string" ? first.event_name : "unknown";
  const standard: Parameter[] = [];
  const custom: Parameter[] = [];
  const context: Parameter[] = [];

  const customData = isPlainObject(first.custom_data) ? first.custom_data : {};
  for (const [key, value] of Object.entries(customData)) {
    if (key === "contents") {
      const items = itemsFromContents(value);
      if (items.length > 0) {
        standard.push(makeParam("meta", "contents", value, "ecommerce"));
      }
      continue;
    }
    const def = getDefinition("meta", `cd[${key}]`);
    const category = def?.category === "ecommerce" ? "ecommerce" : def ? "standard" : "custom";
    const param = makeParam("meta", `cd[${key}]`, value, category);
    if (category === "custom") custom.push(param);
    else standard.push(param);
  }

  const userData = isPlainObject(first.user_data) ? first.user_data : {};
  for (const [key, value] of Object.entries(userData)) {
    context.push(makeParam("meta", `ud[${key}]`, value, "context"));
  }

  for (const [key, value] of Object.entries(first)) {
    if (key === "custom_data" || key === "user_data" || key === "event_name") continue;
    context.push(makeParam("meta", key, value, "context"));
  }

  const customMap = new Map(customData ? Object.entries(customData) : []);
  const value = toNumber(customMap.get("value"));
  const currency = customMap.get("currency");
  const orderId = customMap.get("order_id");
  const isPurchase = eventName.toLowerCase() === "purchase";
  const ecommerce: EcommerceData | undefined =
    isPurchase || value !== undefined || customMap.has("contents") || typeof orderId === "string"
      ? {
          items: itemsFromContents(customMap.get("contents")),
          value,
          currency: typeof currency === "string" ? currency.toUpperCase() : undefined,
          transaction_id: typeof orderId === "string" ? orderId : undefined,
          ...(isPurchase ? { isPurchase: true } : {}),
        }
      : undefined;

  const resolvedServerSide: DecodedEvent["serverSide"] = serverSide ?? {
    kind: "capi",
    badge: "CAPI",
    label: "Meta Conversions API",
    host: url?.hostname.toLowerCase() ?? "graph.facebook.com",
    endpoint: url?.pathname,
  };

  return {
    platform: "meta",
    eventName,
    standardParameters: standard,
    customParameters: custom,
    contextParameters: context,
    ecommerce,
    serverSide: resolvedServerSide,
    meta: {
      pixelId:
        pixelMatch?.[1] ??
        (typeof first.pixel_id === "string" ? first.pixel_id : undefined),
      eventId: typeof first.event_id === "string" ? first.event_id : undefined,
      accessToken: typeof body.access_token === "string" ? "(present)" : undefined,
      protocol:
        resolvedServerSide.kind === "capi_gateway"
          ? "Meta CAPI Gateway"
          : "Meta CAPI (graph events)",
      actionSource: typeof first.action_source === "string" ? first.action_source : undefined,
    },
  };
}