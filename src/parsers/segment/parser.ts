import type {
  DecodedEvent,
  EcommerceData,
  EcommerceItem,
  Parameter,
  RawRequest,
} from "../../core/types";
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

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

const SEGMENT_ENDPOINT_TYPES: Record<string, string> = {
  t: "track",
  track: "track",
  p: "page",
  page: "page",
  i: "identify",
  identify: "identify",
  g: "group",
  group: "group",
  a: "alias",
  alias: "alias",
  s: "screen",
  screen: "screen",
  batch: "batch",
};

function extractSegmentEcommerce(
  props: Record<string, unknown>,
  isPurchase: boolean
): EcommerceData | undefined {
  const products = Array.isArray(props.products) ? props.products : [];
  const items: EcommerceItem[] = products.filter(isPlainObject).map((p) => ({
    item_id:
      p.product_id != null
        ? String(p.product_id)
        : p.sku != null
          ? String(p.sku)
          : p.id != null
            ? String(p.id)
            : undefined,
    item_name: p.name != null ? String(p.name) : undefined,
    price: toNumber(p.price),
    quantity: toNumber(p.quantity),
    category: p.category != null ? String(p.category) : undefined,
    brand: p.brand != null ? String(p.brand) : undefined,
    item_variant: p.variant != null ? String(p.variant) : undefined,
    coupon: p.coupon != null ? String(p.coupon) : undefined,
  }));

  const value = toNumber(props.total ?? props.revenue ?? props.value);
  const currency =
    typeof props.currency === "string" && props.currency
      ? props.currency.toUpperCase()
      : undefined;
  const txId =
    props.order_id != null ? String(props.order_id) : undefined;
  const shipping = toNumber(props.shipping);
  const tax = toNumber(props.tax);
  const coupon = typeof props.coupon === "string" && props.coupon ? props.coupon : undefined;
  const affiliation =
    typeof props.affiliation === "string" && props.affiliation
      ? props.affiliation
      : undefined;

  if (!isPurchase && items.length === 0 && value === undefined && txId === undefined) {
    return undefined;
  }
  return {
    items,
    value,
    currency,
    transaction_id: txId,
    shipping,
    tax,
    coupon,
    affiliation,
    ...(isPurchase ? { isPurchase: true } : {}),
  };
}

export const SegmentParser: MarketingParser = {
  id: "segment",
  platform: "segment",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    const host = url.hostname.toLowerCase();
    return (
      hostMatches(host, "segment.io") ||
      hostMatches(host, "segment.com") ||
      host === "collect.tealiumiq.com" ||
      host === "tags.tiqcdn.com" ||
      detectServerSide(url, request.bodyText)?.platform === "segment"
    );
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const host = url?.hostname.toLowerCase() ?? "";
    const path = url?.pathname ?? "";

    // Tealium loader & collector share the "segment" platform bucket in trackers.ts
    if (host === "tags.tiqcdn.com") {
      const m = path.match(/\/utag\/([^/]+)\/([^/]+)\//);
      return {
        platform: "segment",
        eventName: "Tealium Loader",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: {
          projectId: m ? `${m[1]}/${m[2]}` : undefined,
          protocol: "Tealium iQ (utag.js)",
        },
      };
    }

    if (host === "collect.tealiumiq.com") {
      return parseTealiumCollect(request);
    }

    // Segment CDN loader & project settings
    if (host.startsWith("cdn.segment.")) {
      const settingsMatch = path.match(/\/v1\/projects\/([^/]+)\/settings/);
      const loaderMatch = path.match(/\/analytics\.js\/v1\/([^/]+)\//);
      const writeKey = settingsMatch?.[1] ?? loaderMatch?.[1];
      return {
        platform: "segment",
        eventName: settingsMatch ? "settings" : "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: {
          projectId: writeKey,
          protocol: "Segment Analytics.js",
        },
      };
    }

    // Segment HTTP Tracking API (/v1/t, /v1/p, /v1/i, /v1/batch, ...)
    const rawBody = isPlainObject(request.body)
      ? request.body
      : typeof request.bodyText === "string"
        ? (tryJsonParse(request.bodyText) as Record<string, unknown> | undefined)
        : undefined;
    const envelope = isPlainObject(rawBody) ? rawBody : {};
    const firstBatch =
      Array.isArray(envelope.batch) ? envelope.batch.find(isPlainObject) : undefined;
    const payload = firstBatch ?? envelope;

    const lastSeg = path.split("/").filter(Boolean).pop() ?? "";
    const callType =
      (typeof payload.type === "string" && payload.type) ||
      SEGMENT_ENDPOINT_TYPES[lastSeg] ||
      "track";

    let eventName = callType;
    if (callType === "track" && typeof payload.event === "string" && payload.event) {
      eventName = payload.event;
    } else if (callType === "page") {
      eventName =
        typeof payload.name === "string" && payload.name
          ? `Page: ${payload.name}`
          : "page";
    }

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    if (typeof payload.type === "string" || callType) {
      standard.push(makeParam("segment", "type", callType, "standard"));
    }
    if (typeof payload.event === "string") {
      standard.push(makeParam("segment", "event", payload.event, "standard"));
    }
    if (typeof payload.name === "string") {
      standard.push(makeParam("segment", "name", payload.name, "standard"));
    }

    const props = isPlainObject(payload.properties)
      ? payload.properties
      : isPlainObject(payload.traits)
        ? payload.traits
        : {};
    for (const [k, v] of Object.entries(props)) {
      if (k === "products") continue;
      custom.push(makeParam("segment", k, v, "custom"));
    }

    for (const idKey of ["userId", "anonymousId", "groupId", "previousId", "messageId", "timestamp"]) {
      if (payload[idKey] !== undefined) {
        context.push(
          makeParam(
            "segment",
            idKey,
            payload[idKey],
            "context",
            idKey === "timestamp" ? "timestamp" : "id"
          )
        );
      }
    }

    if (isPlainObject(payload.context)) {
      for (const [k, v] of Object.entries(payload.context)) {
        context.push(makeParam("segment", `context.${k}`, v, "context"));
      }
    }

    const writeKey =
      (typeof payload.writeKey === "string" && payload.writeKey) ||
      (typeof envelope.writeKey === "string" && envelope.writeKey) ||
      undefined;

    const isSegmentPurchase =
      callType === "track" && /^(order completed|purchase)$/i.test(eventName);
    const ecommerce =
      callType === "track"
        ? extractSegmentEcommerce(props, isSegmentPurchase)
        : undefined;

    const ss = url ? detectServerSide(url, request.bodyText) : null;

    return {
      platform: "segment",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(ss ? { serverSide: toServerSideInfo(ss) } : {}),
      meta: {
        projectId: writeKey,
        protocol: ss ? "Segment First-Party Proxy" : "Segment Tracking API",
      },
    };
  },
};

function parseTealiumCollect(request: RawRequest): DecodedEvent {
  const rawBody = isPlainObject(request.body)
    ? request.body
    : typeof request.bodyText === "string"
      ? (tryJsonParse(request.bodyText) as Record<string, unknown> | undefined)
      : undefined;
  const body = isPlainObject(rawBody) ? rawBody : {};
  const data = isPlainObject(body.data) ? body.data : body;

  const merged: Record<string, unknown> = { ...data };
  for (const [k, v] of Object.entries(request.queryParams)) {
    merged[k] = Array.isArray(v) ? v[0] : v;
  }

  const eventName =
    (typeof merged.tealium_event === "string" && merged.tealium_event) ||
    (typeof body.event === "string" && body.event) ||
    "tealium_event";
  const account = typeof merged.tealium_account === "string" ? merged.tealium_account : "";
  const profile = typeof merged.tealium_profile === "string" ? merged.tealium_profile : "";
  const projectId =
    account && profile ? `${account}/${profile}` : account || undefined;

  const standard: Parameter[] = [];
  const custom: Parameter[] = [];
  const context: Parameter[] = [];

  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined) continue;
    if (k === "tealium_event") {
      standard.push(makeParam("segment", k, v, "standard"));
    } else if (k.startsWith("tealium_")) {
      context.push(makeParam("segment", k, v, "context"));
    } else {
      custom.push(makeParam("segment", k, v, "custom"));
    }
  }

  const orderId =
    merged.order_id != null && String(merged.order_id)
      ? String(merged.order_id)
      : undefined;
  const orderValue = toNumber(merged.order_total ?? merged.order_subtotal);
  const orderCurrency =
    typeof merged.order_currency === "string" && merged.order_currency
      ? merged.order_currency.toUpperCase()
      : undefined;
  const isTealiumPurchase =
    /^(purchase|order|order_completed)$/i.test(eventName) || orderId !== undefined;
  const ecommerce: EcommerceData | undefined =
    isTealiumPurchase || orderValue !== undefined
      ? {
          items: [],
          value: orderValue,
          currency: orderCurrency,
          transaction_id: orderId,
          ...(isTealiumPurchase ? { isPurchase: true } : {}),
        }
      : undefined;

  return {
    platform: "segment",
    eventName,
    standardParameters: standard,
    customParameters: custom,
    contextParameters: context,
    ecommerce,
    meta: {
      projectId,
      protocol: "Tealium Collect",
    },
  };
}
