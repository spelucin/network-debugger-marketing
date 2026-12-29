import { describe, expect, it } from "vitest";
import type { EcommerceData, MarketingRequest, Parameter, Platform } from "../../core/types";
import { rawRequest } from "../../test/fixtures";
import {
  computeItemsSubtotal,
  filterRedundantEcommerceParams,
  formatEcommerceTable,
  getItemExtraAttributes,
  hasEcommerceContent,
  isPurchaseRequest,
} from "./ecommerce";

function makeReq(
  platform: Platform,
  eventName: string,
  ecommerce?: EcommerceData
): MarketingRequest {
  const base = rawRequest("https://example.com/collect", { tabId: 1 });
  return {
    ...base,
    platform,
    eventName,
    unknown: false,
    decoded: {
      platform,
      eventName,
      standardParameters: [],
      customParameters: [],
      contextParameters: [],
      ecommerce,
      meta: {},
    },
  };
}

describe("isPurchaseRequest", () => {
  it("recognizes purchase signals across all supported platforms", () => {
    expect(isPurchaseRequest(makeReq("ga4", "purchase"))).toBe(true);
    expect(isPurchaseRequest(makeReq("meta", "Purchase"))).toBe(true);
    expect(isPurchaseRequest(makeReq("tiktok", "CompletePayment"))).toBe(true);
    expect(isPurchaseRequest(makeReq("openai_ads", "order_created"))).toBe(true);
    expect(isPurchaseRequest(makeReq("pinterest", "checkout"))).toBe(true);
    expect(isPurchaseRequest(makeReq("criteo", "trackTransaction"))).toBe(true);
    expect(isPurchaseRequest(makeReq("criteo", "vc"))).toBe(true);
    expect(isPurchaseRequest(makeReq("segment", "Order Completed"))).toBe(true);
    expect(isPurchaseRequest(makeReq("snapchat", "PURCHASE"))).toBe(true);
    expect(isPurchaseRequest(makeReq("bing", "purchase"))).toBe(true);
    expect(isPurchaseRequest(makeReq("twitter", "Purchase"))).toBe(true);
    expect(isPurchaseRequest(makeReq("reddit", "Purchase"))).toBe(true);
    expect(isPurchaseRequest(makeReq("universal_analytics", "transaction"))).toBe(true);
    expect(isPurchaseRequest(makeReq("matomo", "Ecommerce Order"))).toBe(true);
    expect(isPurchaseRequest(makeReq("adobe", "commerce.purchases"))).toBe(true);
  });

  it("respects explicit ecommerce.isPurchase flags such as Adobe PageView with events=purchase", () => {
    const adobeOrder = makeReq("adobe", "PageView", {
      items: [{ item_name: "Runner", price: 90, quantity: 2 }],
      value: 180,
      transaction_id: "ORD-1",
      isPurchase: true,
    });
    expect(isPurchaseRequest(adobeOrder)).toBe(true);
  });

  it("distinguishes Google Ads value/order conversions from remarketing or empty conversions", () => {
    expect(
      isPurchaseRequest(
        makeReq("google_ads", "conversion", {
          items: [],
          value: 214.5,
          currency: "USD",
          transaction_id: "ORD-99",
        })
      )
    ).toBe(true);
    expect(isPurchaseRequest(makeReq("google_ads", "conversion"))).toBe(false);
    expect(
      isPurchaseRequest(
        makeReq("google_ads", "viewthrough_conversion", {
          items: [],
          value: 10,
        })
      )
    ).toBe(false);
  });

  it("does not misclassify non-purchase ecommerce events", () => {
    expect(isPurchaseRequest(makeReq("ga4", "add_to_cart"))).toBe(false);
    expect(isPurchaseRequest(makeReq("meta", "InitiateCheckout"))).toBe(false);
    expect(isPurchaseRequest(makeReq("tiktok", "AddToCart"))).toBe(false);
    expect(isPurchaseRequest(makeReq("openai_ads", "checkout_started"))).toBe(false);
  });
});

describe("filterRedundantEcommerceParams", () => {
  const param = (key: string, value: unknown): Parameter => ({
    key,
    label: key,
    value,
    category: "ecommerce",
    type: "string",
  });

  it("hides GA4 ecommerce scalars and items only when present in EcommerceData", () => {
    const params = [
      param("epn.value", 214.5),
      param("ep.currency", "USD"),
      param("ep.transaction_id", "ORD-1"),
      param("epn.shipping", 0),
      param("epn.tax", 17.5),
      param("ep.coupon", "VIP10"),
      param("ep.items", "[...]"),
      param("ep.payment_type", "card"),
    ];
    const ecommerce: EcommerceData = {
      items: [{ item_id: "SKU-1", price: 197 }],
      value: 214.5,
      currency: "USD",
      transaction_id: "ORD-1",
      shipping: 0,
      tax: 17.5,
      coupon: "VIP10",
    };

    const filtered = filterRedundantEcommerceParams(params, ecommerce, "ga4");
    expect(filtered.map((p) => p.key)).toEqual(["ep.payment_type"]);
  });

  it("preserves parameters whose field is absent from EcommerceData", () => {
    const params = [
      param("cd[value]", "49.50"),
      param("cd[currency]", "USD"),
      param("cd[content_type]", "product"),
    ];
    const ecommerce: EcommerceData = {
      items: [{ item_id: "SKU-1" }],
      // value & currency intentionally omitted
    };
    const filtered = filterRedundantEcommerceParams(params, ecommerce, "meta");
    expect(filtered.map((p) => p.key)).toEqual([
      "cd[value]",
      "cd[currency]",
      "cd[content_type]",
    ]);
  });

  it("keeps OpenAI Ads integer minor-unit amount visible while deduplicating contents and currency", () => {
    const params = [
      param("amount", 21450),
      param("currency", "USD"),
      param("order_id", "ORD-7"),
      param("contents", [{ id: "SKU-1" }]),
    ];
    const ecommerce: EcommerceData = {
      items: [{ item_id: "SKU-1", price: 214.5 }],
      value: 214.5,
      currency: "USD",
      transaction_id: "ORD-7",
      isPurchase: true,
    };
    const filtered = filterRedundantEcommerceParams(params, ecommerce, "openai_ads");
    expect(filtered.map((p) => p.key)).toEqual(["amount"]);
  });
});

describe("getItemExtraAttributes & formatEcommerceTable", () => {
  it("extracts secondary item fields and custom dimensions", () => {
    const attrs = getItemExtraAttributes({
      item_id: "SKU-1",
      item_name: "Trail Jacket",
      item_variant: "Navy / M",
      brand: "Acme",
      category: "Outerwear",
      item_category2: "Rain Shells",
      price: 120,
      quantity: 2,
      discount: 15,
      coupon: "FALL15",
      item_list_name: "Featured",
      custom: { margin_tier: "high", warehouse: "east" },
    });

    expect(attrs).toEqual([
      { key: "discount", label: "Discount", value: 15, isCustom: false },
      { key: "coupon", label: "Coupon", value: "FALL15", isCustom: false },
      { key: "item_list_name", label: "List name", value: "Featured", isCustom: false },
      { key: "item_category2", label: "Category 2", value: "Rain Shells", isCustom: false },
      { key: "margin_tier", label: "margin_tier", value: "high", isCustom: true },
      { key: "warehouse", label: "warehouse", value: "east", isCustom: true },
    ]);
  });

  it("computes item subtotals and formats TSV tables", () => {
    const data: EcommerceData = {
      currency: "USD",
      items: [
        {
          item_id: "SKU-1",
          item_name: "Trail Jacket",
          item_variant: "M",
          brand: "Acme",
          category: "Apparel",
          quantity: 2,
          price: 49.5,
        },
      ],
    };
    expect(hasEcommerceContent(data)).toBe(true);
    expect(computeItemsSubtotal(data.items)).toBe(99);
    const tsv = formatEcommerceTable(data);
    const lines = tsv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Item ID\tItem Name\tVariant");
    expect(lines[1]).toBe("1\tSKU-1\tTrail Jacket\tM\tAcme\tApparel\t2\t49.5\t99\tUSD\t\t");
  });
});
