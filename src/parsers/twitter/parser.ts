import type {
  DecodedEvent,
  EcommerceData,
  EcommerceItem,
  Parameter,
  RawRequest,
} from "../../core/types";
import { isPlainObject, parseFormBody, toNumber, tryJsonParse } from "../../core/url";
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

export const TwitterParser: MarketingParser = {
  id: "twitter",
  platform: "twitter",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    const host = url.hostname;
    if (host === "analytics.twitter.com") return true;
    if (host === "t.co" && url.pathname.startsWith("/i/adsct")) return true;
    if (host === "static.ads-twitter.com") return true;
    return false;
  },

  parse(request: RawRequest): DecodedEvent {
    const q: Record<string, string> = {};
    const url = safeUrl(request.url);
    if (
      url &&
      (url.hostname.toLowerCase() === "static.ads-twitter.com" ||
        url.pathname.endsWith(".js"))
    ) {
      const context: Parameter[] = [];
      url.searchParams.forEach((v, k) => {
        context.push(makeParam("twitter", k, v, "context"));
      });
      return {
        platform: "twitter",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          protocol: "Twitter/X Pixel SDK",
        },
      };
    }
    if (url) {
      for (const [k, v] of url.searchParams) {
        q[k] = v;
      }
    }

    // Merge POST body params (JSON or form-encoded).
    if (isPlainObject(request.body)) {
      for (const [k, v] of Object.entries(request.body)) {
        if (!q[k] && v !== undefined && v !== null) {
          q[k] = typeof v === "string" ? v : JSON.stringify(v);
        }
      }
    } else if (request.bodyText) {
      const trimmed = request.bodyText.trim();
      const json = trimmed.startsWith("{") ? tryJsonParse(trimmed) : undefined;
      if (isPlainObject(json)) {
        for (const [k, v] of Object.entries(json)) {
          if (!q[k] && v !== undefined && v !== null) {
            q[k] = typeof v === "string" ? v : JSON.stringify(v);
          }
        }
      } else {
        for (const [k, v] of Object.entries(parseFormBody(request.bodyText))) {
          if (!q[k]) q[k] = Array.isArray(v) ? (v[0] ?? "") : v;
        }
      }
    }

    const eventName = stringValue(q.event) || stringValue(q.ev) || "PageView";
    const pixelId = stringValue(q.txn_id);

    const standard: Parameter[] = [];
    const context: Parameter[] = [];

    // Standard: conversion parameters
    const STANDARD_KEYS = new Set([
      "event", "ev", "txn_id", "p_id",
      "tw_sale_amount", "tw_order_quantity", "tw_order_id",
      "tw_currency", "tw_value", "tw_num_items",
      "tw_search_string", "tw_content_type", "tw_content_id", "tw_content_name",
    ]);

    for (const [key, value] of Object.entries(q)) {
      if (STANDARD_KEYS.has(key)) {
        standard.push(makeParam("twitter", key, value, "standard"));
      } else {
        context.push(makeParam("twitter", key, value, "context"));
      }
    }

    // Parse contents JSON for ecommerce items
    const contentsRaw = stringValue(q.contents);
    let ecommerceItems: Parameter[] | undefined;
    let parsedItems: EcommerceItem[] = [];
    if (contentsRaw) {
      const parsed = tryJsonParse(contentsRaw);
      if (Array.isArray(parsed)) {
        ecommerceItems = parsed.map((item, i) =>
          makeParam("twitter", `contents[${i}]`, item, "ecommerce", "json")
        );
        parsedItems = parsed.filter(isPlainObject).map((entry) => ({
          item_id:
            entry.content_id != null
              ? String(entry.content_id)
              : entry.id != null
                ? String(entry.id)
                : undefined,
          item_name:
            entry.content_name != null
              ? String(entry.content_name)
              : entry.name != null
                ? String(entry.name)
                : undefined,
          category:
            entry.content_type != null ? String(entry.content_type) : undefined,
          price: toNumber(entry.content_price ?? entry.price),
          quantity: toNumber(entry.num_items ?? entry.quantity),
        }));
      }
    }

    const saleValue = toNumber(q.tw_sale_amount) ?? toNumber(q.tw_value);
    const currencyRaw = stringValue(q.tw_currency);
    const currency = currencyRaw ? currencyRaw.toUpperCase() : undefined;
    const orderId = stringValue(q.tw_order_id) || undefined;
    const isPurchase =
      eventName.toLowerCase() === "purchase" ||
      orderId !== undefined ||
      (saleValue !== undefined && saleValue > 0 && /^tw-/i.test(eventName));
    const ecommerce: EcommerceData | undefined =
      isPurchase || saleValue !== undefined || parsedItems.length > 0 || orderId !== undefined
        ? {
            items: parsedItems,
            value: saleValue,
            currency,
            transaction_id: orderId,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    return {
      platform: "twitter",
      eventName,
      standardParameters: standard,
      customParameters: ecommerceItems ?? [],
      contextParameters: context,
      ecommerce,
      meta: {
        pixelId,
        protocol: "Twitter/X Pixel",
      },
    };
  },
};
