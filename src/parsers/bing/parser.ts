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

const BING_HOSTS = ["bat.bing.com", "bat.r.msn.com", "c.bing.com", "bat.bing.net"];

export const BingParser: MarketingParser = {
  id: "bing",
  platform: "bing",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    return BING_HOSTS.includes(url.hostname);
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    if (url?.pathname.endsWith(".js")) {
      const context: Parameter[] = [];
      url.searchParams.forEach((v, k) => {
        context.push(makeParam("bing", k, v, "context"));
      });
      return {
        platform: "bing",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          protocol: "Microsoft UET SDK",
        },
      };
    }
    const q = request.queryParams;
    const standard: Parameter[] = [];
    const context: Parameter[] = [];
    const ecommerce: Parameter[] = [];

    const standardKeys = ["evt", "ea", "ec", "el", "ev", "gv", "gc"];
    const ecommerceKeys = [
      "ecomm_pagetype",
      "ecomm_prodid",
      "ecomm_query",
      "ecomm_category",
      "ecomm_totalvalue",
      "currency",
      "transaction_id",
      "items",
    ];
    const contextKeys = [
      "ti",
      "msclkid",
      "mid",
      "p",
      "r",
      "tl",
      "res",
      "lt",
      "kn",
      "je",
      "Ver",
      "rn",
      "spa",
      "stg",
    ];

    for (const [key, rawValue] of Object.entries(q)) {
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      for (const value of values) {
        if (standardKeys.includes(key)) {
          standard.push(makeParam("bing", key, value, "standard"));
        } else if (ecommerceKeys.includes(key)) {
          ecommerce.push(makeParam("bing", key, value, "ecommerce"));
        } else if (contextKeys.includes(key)) {
          context.push(makeParam("bing", key, value, "context"));
        } else {
          context.push(makeParam("bing", key, value, "context"));
        }
      }
    }

    const conversionId =
      stringValue(q.ti) ?? stringValue(q.msclkid) ?? stringValue(q.mid);

    const eventName = stringValue(q.evt) || "pageview";
    const pageType = (stringValue(q.ecomm_pagetype) ?? "").toLowerCase();
    const txId = stringValue(q.transaction_id);
    const isPurchase =
      eventName.toLowerCase() === "purchase" ||
      pageType === "purchase" ||
      txId !== undefined;

    const value = toNumber(stringValue(q.gv) ?? stringValue(q.ecomm_totalvalue));
    const currencyRaw = stringValue(q.gc) ?? stringValue(q.currency);
    const currency = currencyRaw ? currencyRaw.toUpperCase() : undefined;

    let items: EcommerceItem[] = [];
    const itemsRaw = stringValue(q.items);
    if (itemsRaw) {
      const parsed = tryJsonParse(itemsRaw);
      if (Array.isArray(parsed)) {
        items = parsed.filter(isPlainObject).map((entry) => ({
          item_id: entry.id != null ? String(entry.id) : undefined,
          item_name: entry.name != null ? String(entry.name) : undefined,
          price: toNumber(entry.price),
          quantity: toNumber(entry.quantity),
        }));
      }
    }
    if (items.length === 0) {
      const prodRaw = stringValue(q.ecomm_prodid);
      if (prodRaw) {
        const parsed = tryJsonParse(prodRaw);
        const ids = Array.isArray(parsed)
          ? parsed
          : prodRaw.split(",").map((s) => s.trim()).filter(Boolean);
        items = ids.map((id) => ({
          item_id: String(id),
          ...(stringValue(q.ecomm_category) ? { category: stringValue(q.ecomm_category) } : {}),
        }));
      }
    }

    const ecommerceData: EcommerceData | undefined =
      isPurchase || value !== undefined || items.length > 0 || txId !== undefined
        ? {
            items,
            value,
            currency,
            transaction_id: txId,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    return {
      platform: "bing",
      eventName,
      standardParameters: standard,
      customParameters: [],
      contextParameters: [...context, ...ecommerce],
      ecommerce: ecommerceData,
      meta: {
        conversionId: conversionId ?? undefined,
        protocol: "Microsoft UET",
      },
    };
  },
};

function stringValue(raw: string | string[] | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const v = Array.isArray(raw) ? (raw[0] ?? "") : raw;
  return v || undefined;
}
