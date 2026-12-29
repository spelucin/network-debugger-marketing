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

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

/** Parse Adobe AppMeasurement product string: `Category;Item;Qty;TotalPrice,...` */
function parseAdobeProducts(productsRaw: string): EcommerceItem[] {
  if (!productsRaw) return [];
  const items: EcommerceItem[] = [];
  for (const entry of productsRaw.split(",")) {
    const parts = entry.split(";");
    const category = parts[0]?.trim() || undefined;
    const itemName = parts[1]?.trim() || undefined;
    const qty = toNumber(parts[2]);
    const totalPrice = toNumber(parts[3]);
    const unitPrice =
      totalPrice !== undefined && qty && qty > 0
        ? Math.round((totalPrice / qty) * 100) / 100
        : totalPrice;
    if (itemName || category) {
      items.push({
        item_id: itemName,
        item_name: itemName,
        category,
        quantity: qty,
        price: unitPrice,
      });
    }
  }
  return items;
}

const APPMEASUREMENT_STANDARD = new Set([
  "pageName",
  "g",
  "r",
  "ch",
  "server",
  "events",
  "products",
  "purchaseID",
  "transactionID",
  "cc",
  "pe",
  "pev1",
  "pev2",
  "v0",
]);

export const AdobeParser: MarketingParser = {
  id: "adobe",
  platform: "adobe",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    const host = url.hostname.toLowerCase();
    return (
      hostMatches(host, "2o7.net") ||
      hostMatches(host, "sc.omtrdc.net") ||
      hostMatches(host, "omniture.com") ||
      hostMatches(host, "tt.omtrdc.net") ||
      hostMatches(host, "demdex.net") ||
      hostMatches(host, "adobedc.net") ||
      hostMatches(host, "assets.adobedtm.com") ||
      hostMatches(host, "launch.adobe.com") ||
      hostMatches(host, "everesttech.net") ||
      detectServerSide(url)?.platform === "adobe"
    );
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const host = url?.hostname.toLowerCase() ?? "";
    const path = url?.pathname ?? "";

    // 1. Adobe Tags (Launch) SDK loader
    if (hostMatches(host, "assets.adobedtm.com") || hostMatches(host, "launch.adobe.com")) {
      return {
        platform: "adobe",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: { protocol: "Adobe Tags (Launch)" },
      };
    }

    const ss = url ? detectServerSide(url) : null;
    const serverSide = ss ? toServerSideInfo(ss) : undefined;

    // 2. Adobe Experience Platform Web SDK (Alloy / Edge Network or 1P Edge)
    if (
      hostMatches(host, "adobedc.net") ||
      /^\/ee\/(?:[a-z0-9-]+\/)?v\d+\/(?:interact|collect)\b/.test(path)
    ) {
      return parseEdgeNetwork(request, url, serverSide);
    }

    // 3. Adobe Target
    if (hostMatches(host, "tt.omtrdc.net")) {
      const client =
        stringValue(request.queryParams.client) ||
        path.match(/\/m2\/([^/]+)\/mbox/)?.[1] ||
        undefined;
      const context: Parameter[] = [];
      for (const [k, rawVal] of Object.entries(request.queryParams)) {
        const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
        for (const v of vals) context.push(makeParam("adobe", k, v, "context"));
      }
      return {
        platform: "adobe",
        eventName: "target_delivery",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          projectId: client,
          protocol: "Adobe Target",
        },
      };
    }

    // 4. Adobe Audience Manager / ECID (Demdex)
    if (hostMatches(host, "demdex.net")) {
      const orgId = stringValue(request.queryParams.d_orgid) || undefined;
      const context: Parameter[] = [];
      for (const [k, rawVal] of Object.entries(request.queryParams)) {
        const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
        for (const v of vals) context.push(makeParam("adobe", k, v, "context"));
      }
      return {
        platform: "adobe",
        eventName: "identity_sync",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          projectId: orgId,
          protocol: "Adobe Experience Cloud ID (Demdex)",
        },
      };
    }

    // 5. Adobe Advertising Cloud (EverestTech)
    if (hostMatches(host, "everesttech.net")) {
      const context: Parameter[] = [];
      for (const [k, rawVal] of Object.entries(request.queryParams)) {
        const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
        for (const v of vals) context.push(makeParam("adobe", k, v, "context"));
      }
      return {
        platform: "adobe",
        eventName: "ad_pixel",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: { protocol: "Adobe Advertising Cloud" },
      };
    }

    // 6. Adobe Analytics (AppMeasurement: /b/ss/<rsid>/...)
    return parseAppMeasurement(request, path, serverSide);
  },
};

function parseAppMeasurement(
  request: RawRequest,
  path: string,
  serverSide?: DecodedEvent["serverSide"]
): DecodedEvent {
  const rsid = path.match(/\/b\/ss\/([^/]+)\//)?.[1];
  const bodyParams = isPlainObject(request.body)
    ? (request.body as Record<string, string | string[]>)
    : {};
  const q: Record<string, string | string[]> = {
    ...bodyParams,
    ...request.queryParams,
  };

  const pe = stringValue(q.pe);
  const pev2 = stringValue(q.pev2);
  let eventName = "PageView";
  if (pe === "lnk_o") eventName = pev2 || "Custom Link";
  else if (pe === "lnk_e") eventName = pev2 || "Exit Link";
  else if (pe === "lnk_d") eventName = pev2 || "Download Link";
  else if (pe) eventName = pev2 || pe;

  const standard: Parameter[] = [];
  const custom: Parameter[] = [];
  const context: Parameter[] = [];

  for (const [key, rawValue] of Object.entries(q)) {
    if (key === "c." || key === ".c") continue;
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    const propMatch = key.match(/^c(\d+)$/);
    const evarMatch = key.match(/^v(\d+)$/);

    for (const value of values) {
      if (APPMEASUREMENT_STANDARD.has(key)) {
        standard.push(makeParam("adobe", key, value, "standard"));
      } else if (propMatch && Number(propMatch[1]) >= 1) {
        const p = makeParam("adobe", key, value, "custom");
        p.label = `Prop ${propMatch[1]}`;
        custom.push(p);
      } else if (evarMatch && Number(evarMatch[1]) >= 1) {
        const p = makeParam("adobe", key, value, "custom");
        p.label = `eVar ${evarMatch[1]}`;
        custom.push(p);
      } else {
        context.push(makeParam("adobe", key, value, "context"));
      }
    }
  }

  const productsStr = stringValue(q.products);
  const items = parseAdobeProducts(productsStr);
  const txId = stringValue(q.purchaseID) || stringValue(q.transactionID) || undefined;
  const currency = stringValue(q.cc).toUpperCase() || undefined;
  const eventsTokens = stringValue(q.events)
    .split(",")
    .map((t) => t.trim().split(/[:=]/)[0]?.toLowerCase() ?? "");
  const isPurchase = eventsTokens.includes("purchase") || txId !== undefined;
  const totalFromItems = items.reduce(
    (sum, it) => sum + (it.price ?? 0) * (it.quantity ?? 1),
    0
  );
  const ecommerce: EcommerceData | undefined =
    isPurchase || items.length > 0 || txId !== undefined
      ? {
          items,
          value: totalFromItems > 0 ? Math.round(totalFromItems * 100) / 100 : undefined,
          currency,
          transaction_id: txId,
          ...(isPurchase ? { isPurchase: true } : {}),
        }
      : undefined;

  return {
    platform: "adobe",
    eventName,
    standardParameters: standard,
    customParameters: custom,
    contextParameters: context,
    ecommerce,
    ...(serverSide ? { serverSide } : {}),
    meta: {
      projectId: rsid,
      protocol: serverSide
        ? "Adobe Analytics (First-Party CNAME)"
        : "Adobe Analytics (AppMeasurement)",
    },
  };
}

function parseEdgeNetwork(
  request: RawRequest,
  url: URL | undefined,
  serverSide?: DecodedEvent["serverSide"]
): DecodedEvent {
  const configId = url?.searchParams.get("configId") ?? undefined;
  const bodyObj = isPlainObject(request.body)
    ? request.body
    : typeof request.bodyText === "string"
      ? (tryJsonParse(request.bodyText) as Record<string, unknown> | undefined)
      : undefined;

  const events = isPlainObject(bodyObj) && Array.isArray(bodyObj.events)
    ? bodyObj.events.filter(isPlainObject)
    : isPlainObject(bodyObj)
      ? [bodyObj]
      : [];
  const first = events[0] ?? {};
  const xdm = isPlainObject(first.xdm) ? first.xdm : {};
  const data = isPlainObject(first.data) ? first.data : {};

  const eventType =
    (typeof xdm.eventType === "string" && xdm.eventType) ||
    (url?.pathname.includes("/interact") ? "interact" : "collect");

  const standard: Parameter[] = [];
  const custom: Parameter[] = [];
  const context: Parameter[] = [];

  if (typeof xdm.eventType === "string") {
    standard.push(makeParam("adobe", "xdm.eventType", xdm.eventType, "standard"));
  }
  if (isPlainObject(xdm.web) && isPlainObject(xdm.web.webPageDetails)) {
    const details = xdm.web.webPageDetails;
    for (const [k, v] of Object.entries(details)) {
      standard.push(makeParam("adobe", `webPageDetails.${k}`, v, "standard"));
    }
  }
  for (const [k, v] of Object.entries(xdm)) {
    if (k === "eventType" || k === "web") continue;
    context.push(makeParam("adobe", `xdm.${k}`, v, "context"));
  }
  for (const [k, v] of Object.entries(data)) {
    custom.push(makeParam("adobe", k, v, "custom"));
  }
  for (const [k, rawVal] of Object.entries(request.queryParams)) {
    const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
    for (const v of vals) context.push(makeParam("adobe", k, v, "context"));
  }

  // Extract AEP Web SDK XDM commerce + productListItems
  const commerce = isPlainObject(xdm.commerce) ? xdm.commerce : {};
  const order = isPlainObject(commerce.order) ? commerce.order : {};
  const rawItems = Array.isArray(xdm.productListItems) ? xdm.productListItems : [];
  const items: EcommerceItem[] = rawItems.filter(isPlainObject).map((entry) => {
    const qty = toNumber(entry.quantity);
    const lineTotal = toNumber(entry.priceTotal);
    const unitPrice =
      lineTotal !== undefined && qty && qty > 0
        ? Math.round((lineTotal / qty) * 100) / 100
        : lineTotal;
    return {
      item_id: entry.SKU != null ? String(entry.SKU) : undefined,
      item_name: entry.name != null ? String(entry.name) : undefined,
      price: unitPrice,
      quantity: qty,
      currency:
        typeof entry.currencyCode === "string"
          ? entry.currencyCode.toUpperCase()
          : undefined,
    };
  });
  const orderValue = toNumber(order.priceTotal);
  const orderCurrency =
    typeof order.currencyCode === "string" && order.currencyCode
      ? order.currencyCode.toUpperCase()
      : undefined;
  const purchaseId =
    typeof order.purchaseID === "string" && order.purchaseID
      ? order.purchaseID
      : undefined;
  const isPurchase =
    eventType.toLowerCase() === "commerce.purchases" ||
    isPlainObject(commerce.purchases) ||
    purchaseId !== undefined;
  const ecommerce: EcommerceData | undefined =
    isPurchase || items.length > 0 || orderValue !== undefined
      ? {
          items,
          value: orderValue,
          currency: orderCurrency,
          transaction_id: purchaseId,
          ...(isPurchase ? { isPurchase: true } : {}),
        }
      : undefined;

  return {
    platform: "adobe",
    eventName: eventType,
    standardParameters: standard,
    customParameters: custom,
    contextParameters: context,
    ecommerce,
    ...(serverSide ? { serverSide } : {}),
    meta: {
      projectId: configId,
      protocol: serverSide
        ? "Adobe Experience Edge (First-Party)"
        : "Adobe Experience Platform Web SDK",
    },
  };
}
