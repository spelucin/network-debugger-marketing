import { describe, expect, it } from "vitest";
import { RedditParser } from "./parser";
import { queryParams, rawRequest } from "../../test/fixtures";

describe("RedditParser", () => {
  it("accepts Reddit pixel, config, and SDK endpoints", () => {
    expect(RedditParser.canParse(rawRequest("https://ads.reddit.com/rp.gif?id=t2_1&event=PageVisit"))).toBe(true);
    expect(RedditParser.canParse(rawRequest("https://alb.reddit.com/snoo.gif?id=a2_1"))).toBe(true);
    expect(RedditParser.canParse(rawRequest("https://pixel-config.reddit.com/pixels/t2_1/config"))).toBe(true);
    expect(RedditParser.canParse(rawRequest("https://www.redditstatic.com/ads/pixel.js"))).toBe(true);
    expect(RedditParser.canParse(rawRequest("https://www.reddit.com/r/javascript"))).toBe(false);
  });

  it("decodes Reddit purchase events with m.* metadata and products", () => {
    const products = encodeURIComponent(
      JSON.stringify([{ id: "sku-1", name: "Hoodie", category: "Apparel", price: 59, quantity: 1 }])
    );
    const qs = `id=t2_abc&event=Purchase&m.value=59&m.currency=usd&m.transactionId=ORD-7&m.products=${products}`;
    const d = RedditParser.parse(
      rawRequest(`https://ads.reddit.com/rp.gif?${qs}`, {
        queryParams: queryParams(qs),
      })
    );
    expect(d.platform).toBe("reddit");
    expect(d.eventName).toBe("Purchase");
    expect(d.meta.pixelId).toBe("t2_abc");
    expect(d.ecommerce?.value).toBe(59);
    expect(d.ecommerce?.currency).toBe("USD");
    expect(d.ecommerce?.transaction_id).toBe("ORD-7");
    expect(d.ecommerce?.items[0]).toMatchObject({
      item_id: "sku-1",
      item_name: "Hoodie",
      price: 59,
    });
  });

  it("unwraps Custom event names and pixel config loads", () => {
    const qs = "id=t2_abc&event=Custom&m.customEventName=TrialStarted";
    const custom = RedditParser.parse(
      rawRequest(`https://alb.reddit.com/snoo.gif?${qs}`, {
        queryParams: queryParams(qs),
      })
    );
    expect(custom.eventName).toBe("TrialStarted");

    const cfg = RedditParser.parse(
      rawRequest("https://pixel-config.reddit.com/pixels/t2_xyz/config")
    );
    expect(cfg.eventName).toBe("config");
    expect(cfg.meta.pixelId).toBe("t2_xyz");
  });
});
