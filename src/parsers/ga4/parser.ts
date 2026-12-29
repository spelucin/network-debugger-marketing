import type { RawRequest } from "../../core/types";
import {
  isPlainObject,
  parseQuery,
  toNumber,
  tryJsonParse,
} from "../../core/url";
import { getDefinition, bareName } from "../../definitions";
import {
  detectGoogleTagGateway,
  toGatewayInfo,
} from "../../shared/detection/google-tag-gateway";
import {
  detectServerSide,
  toServerSideInfo,
} from "../../shared/detection/server-side";
import { makeParam, type MarketingParser } from "../types";
import type {
  DecodedEvent,
  EcommerceData,
  EcommerceItem,
  ParamCategory,
  Parameter,
} from "../../core/types";

const GA4_HOST_RE = /(^|\.)(google-analytics\.com|analytics\.google\.com)$/;
// Collect endpoints seen in the wild: /g/collect (web), /mp/collect
// (Measurement Protocol), /j/collect (some gtag builds), plus doubled-slash
// variants (//collect) served by misconfigured tag recipes.
const GA4_PATH_RE = /^\/+(?:(?:g|mp|j)\/)?collect$/;

const EVENT_PREFIXES: Array<{ prefix: string; category: ParamCategory }> = [
  { prefix: "epn.", category: "standard" },
  { prefix: "ep.", category: "standard" },
  { prefix: "upn.", category: "context" },
  { prefix: "up.", category: "context" },
  { prefix: "seg.", category: "context" },
];

const ITEM_FIELD_KEYS: Record<string, keyof EcommerceItem> = {
  id: "item_id",
  nm: "item_name",
  br: "brand",
  ca: "category",
  c2: "item_category2",
  c3: "item_category3",
  c4: "item_category4",
  c5: "item_category5",
  va: "item_variant",
  pr: "price",
  qt: "quantity",
  cp: "coupon",
  ds: "discount",
  ps: "position",
  lp: "position",
  ln: "item_list_name",
  li: "item_list_id",
  af: "affiliation",
  lo: "location_id",
  cur: "currency",
};

const NUMERIC_ITEM_FIELDS = new Set(["pr", "qt", "ps", "lp", "ds"]);

function decodeItemField(
  field: string,
  value: string
): [keyof EcommerceItem, unknown] | undefined {
  const key = ITEM_FIELD_KEYS[field];
  if (!key) return undefined;
  if (NUMERIC_ITEM_FIELDS.has(field)) {
    return [key, toNumber(value) ?? value];
  }
  if (field === "cur") return [key, value.toUpperCase()];
  return [key, value];
}

/**
 * Decode modern GA4 `gtag.js` tilde-delimited product strings:
 * `pr1=idSKU1~nmMerino Beanie~brAtlas~caApparel~pr49.5~qt2~k0color~v0charcoal`
 */
function parseTildeProduct(raw: string): EcommerceItem {
  const item: EcommerceItem = {};
  const customKeys = new Map<string, string>();
  const customVals = new Map<string, string>();
  // `~~` escapes a literal tilde inside a GA4 product field value.
  const escaped = raw.replace(/~~/g, "\u0000");
  for (const token of escaped.split("~")) {
    if (token.length < 2) continue;
    const restored = token.replace(/\u0000/g, "~");
    const km = restored.match(/^k(\d+)(.*)$/);
    if (km) {
      customKeys.set(km[1]!, km[2]!);
      continue;
    }
    const vm = restored.match(/^v(\d+)(.*)$/);
    if (vm) {
      customVals.set(vm[1]!, vm[2]!);
      continue;
    }
    const prefix3 = restored.slice(0, 3);
    if (prefix3 === "cur") {
      const decoded = decodeItemField("cur", restored.slice(3));
      if (decoded) item[decoded[0]] = decoded[1];
      continue;
    }
    const prefix2 = restored.slice(0, 2);
    const decoded = decodeItemField(prefix2, restored.slice(2));
    if (decoded) {
      item[decoded[0]] = decoded[1];
    }
  }
  if (customKeys.size > 0) {
    const custom: Record<string, unknown> = {};
    for (const [idx, kName] of customKeys) {
      if (!kName) continue;
      const vRaw = customVals.get(idx) ?? "";
      custom[kName] = toNumber(vRaw) ?? vRaw;
    }
    if (Object.keys(custom).length > 0) item.custom = custom;
  }
  return item;
}

function extractTildeItems(q: Record<string, string | string[]>): EcommerceItem[] {
  const grouped = new Map<number, EcommerceItem>();
  for (const [key, rawValue] of Object.entries(q)) {
    const m = key.match(/^pr(\d+)$/);
    if (!m) continue;
    const index = Number(m[1]);
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    const first = values[0];
    if (!first) continue;
    const parsed = parseTildeProduct(first);
    if (Object.keys(parsed).length > 0) grouped.set(index, parsed);
  }
  return [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item);
}

function extractCompressedItems(q: Record<string, string | string[]>): EcommerceItem[] {
  const grouped = new Map<number, EcommerceItem>();
  const customKeys = new Map<number, Map<string, string>>();
  const customVals = new Map<number, Map<string, string>>();

  for (const [key, rawValue] of Object.entries(q)) {
    const m = key.match(/^pr(\d+)([a-z0-9]+)$/);
    if (!m) continue;
    const index = Number(m[1]);
    const field = m[2] as string;
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    const first = values[0] ?? "";

    const km = field.match(/^k(\d+)$/);
    if (km) {
      const bucket = customKeys.get(index) ?? new Map<string, string>();
      bucket.set(km[1]!, first);
      customKeys.set(index, bucket);
      continue;
    }
    const vm = field.match(/^v(\d+)$/);
    if (vm) {
      const bucket = customVals.get(index) ?? new Map<string, string>();
      bucket.set(vm[1]!, first);
      customVals.set(index, bucket);
      continue;
    }

    for (const value of values) {
      const decoded = decodeItemField(field, value);
      if (!decoded) continue;
      const [itemKey, itemValue] = decoded;
      const item = grouped.get(index) ?? {};
      item[itemKey] = itemValue;
      grouped.set(index, item);
    }
  }

  for (const [index, kMap] of customKeys) {
    const vMap = customVals.get(index);
    const custom: Record<string, unknown> = {};
    for (const [slot, kName] of kMap) {
      if (!kName) continue;
      const raw = vMap?.get(slot) ?? "";
      custom[kName] = toNumber(raw) ?? raw;
    }
    if (Object.keys(custom).length > 0) {
      const item = grouped.get(index) ?? {};
      item.custom = custom;
      grouped.set(index, item);
    }
  }

  const items = [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, item]) => item);
  return items.filter((item) => Object.keys(item).length > 0);
}

function normalizeItemEntry(entry: Record<string, unknown>): EcommerceItem {
  const item: EcommerceItem = {};
  for (const [k, v] of Object.entries(entry)) {
    if (k === "price" || k === "quantity" || k === "position" || k === "discount") {
      item[k] = toNumber(v);
    } else if (k === "index") {
      item.position = toNumber(v);
    } else if (k === "item_id" || k === "id") {
      item.item_id = String(v);
    } else if (k === "item_name" || k === "name") {
      item.item_name = String(v);
    } else if (k === "item_brand" || k === "brand") {
      item.brand = String(v);
    } else if (k === "item_category" || k === "category") {
      item.category = String(v);
    } else {
      item[k] = v;
    }
  }
  return item;
}

function extractJsonItems(q: Record<string, string | string[]>): EcommerceItem[] {
  const candidates = ["ep.items", "epn.items", "items"];
  for (const key of candidates) {
    const raw = q[key];
    if (raw === undefined) continue;
    const value = Array.isArray(raw) ? raw[0] : raw;
    const parsed = tryJsonParse(value ?? "");
    if (Array.isArray(parsed)) {
      return parsed.filter(isPlainObject).map(normalizeItemEntry);
    }
  }
  return [];
}

function buildEcommerce(
  standard: Parameter[],
  items: EcommerceItem[],
  isPurchase: boolean
): EcommerceData | undefined {
  const data: EcommerceData = { items, ...(isPurchase ? { isPurchase: true } : {}) };
  for (const p of standard) {
    const name = bareName("ga4", p.key);
    if (name === "value" && p.value !== undefined) {
      data.value = toNumber(p.value);
    } else if (name === "currency" && p.value !== undefined) {
      data.currency = String(p.value).toUpperCase();
    } else if (name === "transaction_id" && p.value !== undefined) {
      data.transaction_id = String(p.value);
    } else if (name === "shipping") {
      data.shipping = toNumber(p.value);
    } else if (name === "tax") {
      data.tax = toNumber(p.value);
    } else if (name === "coupon") {
      data.coupon = String(p.value);
    } else if (name === "affiliation") {
      data.affiliation = String(p.value);
    }
  }
  if (
    !isPurchase &&
    items.length === 0 &&
    data.value === undefined &&
    data.transaction_id === undefined
  ) {
    return undefined;
  }
  return data;
}

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

export const Ga4Parser: MarketingParser = {
  id: "ga4",
  platform: "ga4",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    // GA4 measurement relayed through DoubleClick (consent-mode / Signals):
    // same /g/collect shape, different host. The strict G-… tid check does
    // not apply to the relay.
    const isStatsRelay =
      url.hostname === "stats.g.doubleclick.net" && url.pathname === "/g/collect";
    const tid =
      stringValue(request.queryParams.tid) ||
      stringValue(request.queryParams.measurement_id);
    if (
      ((GA4_HOST_RE.test(url.hostname) && GA4_PATH_RE.test(url.pathname)) ||
        isStatsRelay) &&
      (isStatsRelay || /^G-[A-Z0-9]+$/i.test(tid))
    ) {
      return true;
    }
    if (detectServerSide(url, request.bodyText)?.platform === "ga4") {
      return true;
    }
    return detectGoogleTagGateway(url)?.kind === "ga4_collect";
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const gtg = url ? detectGoogleTagGateway(url) : null;
    const ss = url ? detectServerSide(url, request.bodyText) : null;

    // 0. Server-hosted gtag.js loader on sGTM domain
    if (ss?.isLoader) {
      const context: Parameter[] = [];
      for (const [k, rawVal] of Object.entries(request.queryParams)) {
        const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
        for (const v of vals) context.push(makeParam("ga4", k, v, "context"));
      }
      return {
        platform: "ga4",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        serverSide: toServerSideInfo(ss),
        meta: {
          measurementId: stringValue(request.queryParams.id) || undefined,
          protocol: "GA4 gtag.js (sGTM)",
        },
      };
    }

    // 1. GA4 Measurement Protocol JSON payload (`/mp/collect?measurement_id=G-...`)
    const jsonBody = isPlainObject(request.body)
      ? request.body
      : typeof request.bodyText === "string" && request.bodyText.trim().startsWith("{")
        ? tryJsonParse(request.bodyText)
        : undefined;
    if (isPlainObject(jsonBody) && Array.isArray(jsonBody.events)) {
      return parseMeasurementProtocolJson(request, jsonBody, ss ? toServerSideInfo(ss) : undefined);
    }

    // GA4 batches events as newline-delimited query strings in POST bodies
    // (sendBeacon / fetch). Merge the first event line beneath queryParams so
    // shared transport keys (tid, v, cid, sid) stay authoritative.
    let bodyParams: Record<string, string | string[]> = {};
    if (typeof request.bodyText === "string" && request.bodyText.trim().length > 0) {
      const firstLine = request.bodyText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.includes("="));
      if (firstLine) bodyParams = parseQuery(`?${firstLine}`);
    } else if (isPlainObject(request.body)) {
      bodyParams = request.body as Record<string, string | string[]>;
    }
    const q: Record<string, string | string[]> = {
      ...bodyParams,
      ...request.queryParams,
    };
    const eventName = stringValue(q.en) || "unknown";

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    for (const [key, rawValue] of Object.entries(q)) {
      if (key === "en" || key === "tid") continue;
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];

      if (key.match(/^pr\d+(?:[a-z0-9]+)?$/)) continue; // consumed by ecommerce

      let category: ParamCategory | undefined;
      let bareKey = key;
      for (const { prefix, category: cat } of EVENT_PREFIXES) {
        if (key.startsWith(prefix)) {
          category = cat;
          bareKey = key.slice(prefix.length);
          break;
        }
      }
      if (bareKey === "items") continue; // rendered in the ecommerce section

      const def = getDefinition("ga4", key);
      category = def?.category ?? category ?? "custom";

      for (const value of values) {
        const isNumeric = category === "standard" && /^epn\./.test(key);
        const parsedValue = isNumeric ? (toNumber(value) ?? value) : value;
        standard.push(
          makeParam("ga4", key, parsedValue, category, isNumeric ? "number" : undefined)
        );
        if (category !== "standard") {
          // keep context/custom separate; re-route the just-built param
          const param = standard.pop()!;
          (category === "context" ? context : custom).push(param);
        }
      }
    }

    const items = [
      ...extractTildeItems(q),
      ...extractCompressedItems(q),
      ...extractJsonItems(q),
    ];
    const isPurchase = eventName.toLowerCase() === "purchase";
    const ecommerce = buildEcommerce(standard, items, isPurchase);

    return {
      platform: "ga4",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(gtg ? { gateway: toGatewayInfo(gtg) } : {}),
      ...(ss ? { serverSide: toServerSideInfo(ss) } : {}),
      meta: {
        measurementId: stringValue(q.tid) || stringValue(q.measurement_id),
        version: stringValue(q.v),
        clientId: stringValue(q.cid),
        sessionId: stringValue(q.sid),
        protocol:
          ss?.badge === "MP"
            ? "GA4 Measurement Protocol"
            : ss?.kind === "sgtm"
              ? "GA4 collect (sGTM)"
              : "GA4 collect",
      },
    };
  },
};

function parseMeasurementProtocolJson(
  request: RawRequest,
  body: Record<string, unknown>,
  serverSide: DecodedEvent["serverSide"]
): DecodedEvent {
  const q = request.queryParams;
  const firstEvent =
    (Array.isArray(body.events) ? body.events.find(isPlainObject) : undefined) ?? {};
  const eventName =
    typeof firstEvent.name === "string" && firstEvent.name
      ? firstEvent.name
      : "unknown";
  const params = isPlainObject(firstEvent.params) ? firstEvent.params : {};

  const standard: Parameter[] = [];
  const custom: Parameter[] = [];
  const context: Parameter[] = [];
  let items: EcommerceItem[] = [];

  for (const [k, v] of Object.entries(params)) {
    if (k === "items" && Array.isArray(v)) {
      items = v.filter(isPlainObject).map(normalizeItemEntry);
      continue;
    }
    const def = getDefinition("ga4", k);
    const category = def?.category ?? "standard";
    const p = makeParam(
      "ga4",
      k,
      v,
      category,
      typeof v === "number" ? "number" : undefined
    );
    if (category === "context") context.push(p);
    else if (category === "custom") custom.push(p);
    else standard.push(p);
  }

  if (typeof body.client_id === "string") {
    context.push(makeParam("ga4", "client_id", body.client_id, "context", "id"));
  }
  if (typeof body.user_id === "string") {
    context.push(makeParam("ga4", "user_id", body.user_id, "context", "id"));
  }
  if (isPlainObject(body.user_properties)) {
    for (const [k, entry] of Object.entries(body.user_properties)) {
      const val = isPlainObject(entry) && "value" in entry ? entry.value : entry;
      context.push(makeParam("ga4", `up.${k}`, val, "context"));
    }
  }
  if (q.api_secret) {
    context.push(makeParam("ga4", "api_secret", "(present)", "context"));
  }

  const isPurchase = eventName.toLowerCase() === "purchase";
  const ecommerce = buildEcommerce(standard, items, isPurchase);

  return {
    platform: "ga4",
    eventName,
    standardParameters: standard,
    customParameters: custom,
    contextParameters: context,
    ecommerce,
    ...(serverSide ? { serverSide } : {}),
    meta: {
      measurementId:
        stringValue(q.measurement_id) || stringValue(q.tid) || undefined,
      clientId: typeof body.client_id === "string" ? body.client_id : undefined,
      protocol: "GA4 Measurement Protocol",
    },
  };
}

function safeUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}