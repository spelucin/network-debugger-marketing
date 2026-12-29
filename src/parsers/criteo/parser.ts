import type {
  DecodedEvent,
  EcommerceData,
  EcommerceItem,
  Parameter,
  ParamCategory,
  ParameterType,
  RawRequest,
} from "../../core/types";
import { isPlainObject, safeDecode, toNumber, tryJsonParse } from "../../core/url";
import { makeParam, type MarketingParser } from "../types";

function parseSiteType(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const map: Record<string, string> = { d: "Desktop", m: "Mobile", t: "Tablet" };
  return map[val.toLowerCase()] || val;
}

function mergeParams(...sources: Record<string, string>[]): Record<string, string> {
  return Object.assign({}, ...sources);
}

function parsePostBody(body: unknown, bodyText: string | undefined): Record<string, string> {
  if (isPlainObject(body)) {
    return Object.fromEntries(
      Object.entries(body).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])
    );
  }
  const raw = bodyText ?? (typeof body === "string" ? body : undefined);
  if (!raw) return {};
  const json = tryJsonParse(raw);
  if (isPlainObject(json)) {
    return Object.fromEntries(
      Object.entries(json).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])
    );
  }
  const params: Record<string, string> = {};
  for (const pair of raw.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawVal = eq === -1 ? "" : pair.slice(eq + 1);
    const key = safeDecode(rawKey);
    if (key) params[key] = safeDecode(rawVal);
  }
  return params;
}

export const CriteoParser: MarketingParser = {
  id: "criteo",
  platform: "criteo",

  canParse(req: RawRequest): boolean {
    try {
      const url = new URL(req.url);
      const host = url.hostname.toLowerCase();
      return host.endsWith(".criteo.com") || host.endsWith(".criteo.net");
    } catch {
      return false;
    }
  },

  parse(req: RawRequest): DecodedEvent {
    const url = new URL(req.url);
    if (
      url.hostname.toLowerCase() === "static.criteo.net" ||
      url.pathname.endsWith(".js")
    ) {
      const context: Parameter[] = [];
      url.searchParams.forEach((v, k) => {
        context.push(makeParam("criteo", k, v, "context"));
      });
      return {
        platform: "criteo",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          protocol: "Criteo OneTag SDK",
        },
      };
    }
    const urlParams: Record<string, string> = {};
    url.searchParams.forEach((v, k) => { urlParams[k] = v; });
    const postParams = parsePostBody(req.body, req.bodyText);
    const all = mergeParams(urlParams, postParams);

    const standard: Parameter[] = [];
    const context: Parameter[] = [];
    const custom: Parameter[] = [];

    const add = (name: string, value: string | undefined, category: ParamCategory, type?: ParameterType) => {
      if (value !== undefined && value !== "") {
        const p = makeParam("criteo", name, value, category, type);
        if (category === "standard" || category === "ecommerce") {
          standard.push(p);
        } else if (category === "context") {
          context.push(p);
        } else {
          custom.push(p);
        }
      }
    };

    add("e", all.e, "standard");
    add("a", all.a, "context", "id");
    add("item", all.item, "ecommerce", "json");
    add("productid", all.productid, "ecommerce", "json");
    add("transactionid", all.transactionid, "ecommerce", "id");
    add("deduplication", all.deduplication, "ecommerce", "number");
    add("new_customer", all.new_customer, "standard", "boolean");
    add("sc", all.sc, "context", "json");
    add("retailerVisitorId", all.retailerVisitorId, "context", "id");
    add("customerId", all.customerId, "context", "id");
    add("siteType", parseSiteType(all.siteType), "context");
    add("type", parseSiteType(all.type), "context");
    add("external_advids", all.external_advids, "context", "json");
    add("fu", all.fu, "context", "url");
    add("tld", all.tld, "context");
    add("v", all.v, "context");
    add("p0", all.p0, "context");
    add("ci", all.ci, "context");
    add("glb", all.glb, "context");

    const eventName = all.e || "unknown";
    const isPurchase =
      /^(tracktransaction|vc|purchase)$/i.test(eventName) ||
      Boolean(all.transactionid);

    let items: EcommerceItem[] = [];
    if (all.item) {
      const parsed = tryJsonParse(all.item);
      const list = Array.isArray(parsed)
        ? parsed
        : isPlainObject(parsed)
          ? [parsed]
          : [];
      items = list.filter(isPlainObject).map((entry) => ({
        item_id: entry.id != null ? String(entry.id) : undefined,
        price: toNumber(entry.price),
        quantity: toNumber(entry.quantity),
      }));
    }
    if (items.length === 0 && all.productid) {
      const parsed = tryJsonParse(all.productid);
      const list = Array.isArray(parsed)
        ? parsed
        : all.productid.split(",").map((s) => s.trim()).filter(Boolean);
      items = list.map((id) => ({ item_id: String(id) }));
    }

    const computedTotal = items.reduce(
      (sum, it) =>
        it.price !== undefined ? sum + it.price * (it.quantity ?? 1) : sum,
      0
    );
    const hasPricedItem = items.some((it) => it.price !== undefined);
    const ecommerce: EcommerceData | undefined =
      isPurchase || items.length > 0 || Boolean(all.transactionid)
        ? {
            items,
            value: hasPricedItem
              ? Math.round(computedTotal * 100) / 100
              : undefined,
            transaction_id: all.transactionid || undefined,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    return {
      platform: "criteo",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      meta: {
        conversionId: all.transactionid || undefined,
        protocol: "Criteo OneTag",
      },
    };
  },
};
