import { describe, expect, it } from "vitest";
import { SegmentParser } from "./parser";
import { rawRequest } from "../../test/fixtures";

describe("SegmentParser", () => {
  it("accepts Segment and Tealium endpoints", () => {
    expect(SegmentParser.canParse(rawRequest("https://api.segment.io/v1/t"))).toBe(true);
    expect(SegmentParser.canParse(rawRequest("https://cdn.segment.com/analytics.js/v1/WK123/analytics.min.js"))).toBe(true);
    expect(SegmentParser.canParse(rawRequest("https://collect.tealiumiq.com/event"))).toBe(true);
    expect(SegmentParser.canParse(rawRequest("https://tags.tiqcdn.com/utag/acct/prof/prod/utag.js"))).toBe(true);
    expect(SegmentParser.canParse(rawRequest("https://example.com/v1/t"))).toBe(false);
  });

  it("decodes Segment track calls with ecommerce products", () => {
    const d = SegmentParser.parse(
      rawRequest("https://api.segment.io/v1/t", {
        method: "POST",
        body: {
          type: "track",
          event: "Order Completed",
          userId: "u-42",
          writeKey: "WK-99",
          properties: {
            order_id: "ORD-55",
            total: 79.5,
            currency: "usd",
            coupon: "VIP",
            products: [{ product_id: "p-1", name: "Backpack", price: 79.5, quantity: 1 }],
          },
        },
      })
    );
    expect(d.platform).toBe("segment");
    expect(d.eventName).toBe("Order Completed");
    expect(d.meta.projectId).toBe("WK-99");
    expect(d.ecommerce?.transaction_id).toBe("ORD-55");
    expect(d.ecommerce?.value).toBe(79.5);
    expect(d.ecommerce?.currency).toBe("USD");
    expect(d.ecommerce?.items[0]).toMatchObject({
      item_id: "p-1",
      item_name: "Backpack",
      price: 79.5,
    });
    expect(d.customParameters.some((p) => p.key === "coupon" && p.value === "VIP")).toBe(true);
  });

  it("decodes Segment batch payloads and Tealium collect calls", () => {
    const batch = SegmentParser.parse(
      rawRequest("https://events.segment.com/v1/batch", {
        method: "POST",
        body: {
          writeKey: "WK-BATCH",
          batch: [{ type: "page", name: "Pricing", anonymousId: "anon-1" }],
        },
      })
    );
    expect(batch.eventName).toBe("Page: Pricing");
    expect(batch.meta.projectId).toBe("WK-BATCH");

    const tealium = SegmentParser.parse(
      rawRequest("https://collect.tealiumiq.com/event", {
        method: "POST",
        body: {
          data: {
            tealium_account: "acme",
            tealium_profile: "main",
            tealium_event: "cart_add",
            product_sku: "SKU-7",
          },
        },
      })
    );
    expect(tealium.eventName).toBe("cart_add");
    expect(tealium.meta.projectId).toBe("acme/main");
    expect(tealium.customParameters.some((p) => p.key === "product_sku")).toBe(true);
  });
});
