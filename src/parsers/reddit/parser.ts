import type {
  DecodedEvent,
  EcommerceData,
  EcommerceItem,
  Parameter,
  RawRequest,
} from "../../core/types";
import { isPlainObject, toNumber, tryJsonParse } from "../../core/url";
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

function extractProducts(raw: unknown): EcommerceItem[] {
  const parsed = typeof raw === "string" ? tryJsonParse(raw) : raw;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isPlainObject).map((entry) => ({
    item_id: entry.id != null ? String(entry.id) : undefined,
    item_name: entry.name != null ? String(entry.name) : undefined,
    category: entry.category != null ? String(entry.category) : undefined,
    price: toNumber(entry.price),
    quantity: toNumber(entry.quantity),
  }));
}

const STANDARD_KEYS = new Set([
  "event",
  "ev",
  "customEventName",
  "m.customEventName",
  "value",
  "m.value",
  "currency",
  "m.currency",
  "transactionId",
  "m.transactionId",
  "transaction_id",
  "itemCount",
  "m.itemCount",
  "item_count",
  "conversionId",
  "m.conversionId",
  "conversion_id",
]);

export const RedditParser: MarketingParser = {
  id: "reddit",
  platform: "reddit",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    const host = url.hostname.toLowerCase();
    if (
      host === "ads.reddit.com" ||
      host === "alb.reddit.com" ||
      host === "pixel-config.reddit.com"
    ) {
      return true;
    }
    if ((host === "redditmedia.com" || host.endsWith(".redditmedia.com")) && url.pathname.startsWith("/pixel")) {
      return true;
    }
    if (host === "www.redditstatic.com" && url.pathname.startsWith("/ads/")) {
      return true;
    }
    return false;
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const host = url?.hostname.toLowerCase() ?? "";
    const path = url?.pathname ?? "";

    if (host === "www.redditstatic.com") {
      return {
        platform: "reddit",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: { protocol: "Reddit Pixel SDK" },
      };
    }

    if (host === "pixel-config.reddit.com") {
      const configMatch = path.match(/\/pixels\/([^/?#]+)\/config/i);
      const pixelId = configMatch?.[1] ?? (stringValue(request.queryParams.id) || undefined);
      return {
        platform: "reddit",
        eventName: "config",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: {
          pixelId,
          protocol: "Reddit Pixel Config",
        },
      };
    }

    const bodyObj = isPlainObject(request.body)
      ? request.body
      : typeof request.bodyText === "string"
        ? (tryJsonParse(request.bodyText) as Record<string, unknown> | undefined)
        : undefined;

    const merged: Record<string, unknown> = {};
    if (isPlainObject(bodyObj)) {
      for (const [k, v] of Object.entries(bodyObj)) merged[k] = v;
    }
    for (const [k, v] of Object.entries(request.queryParams)) {
      merged[k] = Array.isArray(v) ? v[0] : v;
    }

    const rawEvent =
      (typeof merged.event === "string" && merged.event) ||
      (typeof merged.ev === "string" && merged.ev) ||
      "";
    const customName =
      (typeof merged.customEventName === "string" && merged.customEventName) ||
      (typeof merged["m.customEventName"] === "string" && merged["m.customEventName"]) ||
      "";
    const eventName =
      rawEvent.toLowerCase() === "custom" && customName
        ? customName
        : rawEvent || (path === "/tpm" ? "tpm" : "PageVisit");

    const pixelId =
      (typeof merged.id === "string" && merged.id) ||
      (typeof merged.pixel_id === "string" && merged.pixel_id) ||
      (typeof merged.advertiser_id === "string" && merged.advertiser_id) ||
      undefined;

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    const productsRaw = merged.products ?? merged["m.products"];
    const items = extractProducts(productsRaw);

    for (const [key, value] of Object.entries(merged)) {
      if (value === undefined || value === "") continue;
      if (key === "products" || key === "m.products") {
        standard.push(
          makeParam("reddit", key, items.length > 0 ? items : value, "ecommerce", "json")
        );
      } else if (STANDARD_KEYS.has(key)) {
        standard.push(makeParam("reddit", key, value, "standard"));
      } else if (key.startsWith("m.")) {
        custom.push(makeParam("reddit", key, value, "custom"));
      } else {
        context.push(makeParam("reddit", key, value, "context"));
      }
    }

    const value = toNumber(merged.value ?? merged["m.value"]);
    const currencyRaw = merged.currency ?? merged["m.currency"];
    const currency =
      typeof currencyRaw === "string" && currencyRaw
        ? currencyRaw.toUpperCase()
        : undefined;
    const txRaw =
      merged.transactionId ?? merged["m.transactionId"] ?? merged.transaction_id;
    const transactionId =
      typeof txRaw === "string" && txRaw ? txRaw : undefined;

    const isPurchase = eventName.toLowerCase() === "purchase";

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

    const convIdRaw =
      merged.conversionId ?? merged["m.conversionId"] ?? merged.conversion_id;
    const eventId =
      typeof convIdRaw === "string" && convIdRaw ? convIdRaw : undefined;

    return {
      platform: "reddit",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      meta: {
        pixelId,
        ...(eventId ? { eventId } : {}),
        protocol: "Reddit Pixel",
      },
    };
  },
};
