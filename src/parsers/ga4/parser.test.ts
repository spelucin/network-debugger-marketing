import { describe, expect, it } from "vitest";
import { Ga4Parser } from "./parser";
import { queryParams, rawRequest } from "../../test/fixtures";

const G = (path: string, qs: string) =>
  rawRequest(`https://www.google-analytics.com${path}?${qs}`, {
    queryParams: queryParams(qs),
  });

describe("Ga4Parser.canParse", () => {
  it("accepts /g/collect with a valid G- id", () => {
    const r = G("/g/collect", "v=2&tid=G-ABC123&en=page_view");
    expect(Ga4Parser.canParse(r)).toBe(true);
  });

  it("accepts /mp/collect (Measurement Protocol)", () => {
    const r = G("/mp/collect", "tid=G-ABC123&en=page_view");
    expect(Ga4Parser.canParse(r)).toBe(true);
  });

  it("accepts /j/collect", () => {
    const r = G("/j/collect", "v=2&tid=G-ABC123&en=page_view");
    expect(Ga4Parser.canParse(r)).toBe(true);
  });

  it("accepts doubled-slash collect paths", () => {
    const r = G("//collect", "v=2&tid=G-ABC123&en=page_view");
    expect(Ga4Parser.canParse(r)).toBe(true);
  });

  it("rejects non-GA4 hosts", () => {
    const r = rawRequest("https://example.com/g/collect?tid=G-ABC123&en=page_view", {
      queryParams: queryParams("tid=G-ABC123&en=page_view"),
    });
    expect(Ga4Parser.canParse(r)).toBe(false);
  });

  it("rejects GA4 host without a measurement id", () => {
    const r = G("/g/collect", "v=2&en=page_view");
    expect(Ga4Parser.canParse(r)).toBe(false);
  });

  it("accepts the stats.g.doubleclick.net consent-mode relay", () => {
    const r = rawRequest(
      "https://stats.g.doubleclick.net/g/collect?v=2&tid=G-ABC123&en=purchase&t=web&cid=123",
      { queryParams: queryParams("v=2&tid=G-ABC123&en=purchase&t=web&cid=123") }
    );
    expect(Ga4Parser.canParse(r)).toBe(true);
  });

  it("accepts the relay even without a tid", () => {
    const r = rawRequest("https://stats.g.doubleclick.net/g/collect?v=2&en=page_view", {
      queryParams: queryParams("v=2&en=page_view"),
    });
    expect(Ga4Parser.canParse(r)).toBe(true);
  });

  it("still rejects stats.g /r/collect (that is Ads Signals)", () => {
    const r = rawRequest("https://stats.g.doubleclick.net/r/collect?tid=G-ABC123", {
      queryParams: queryParams("tid=G-ABC123"),
    });
    expect(Ga4Parser.canParse(r)).toBe(false);
  });
});

describe("Ga4Parser.parse", () => {
  it("decodes a relayed stats.g event like a direct one", () => {
    const r = rawRequest(
      "https://stats.g.doubleclick.net/g/collect?v=2&tid=G-ABC123&cid=9.8&en=purchase&epn.value=19.99",
      {
        queryParams: queryParams(
          "v=2&tid=G-ABC123&cid=9.8&en=purchase&epn.value=19.99"
        ),
      }
    );
    const d = Ga4Parser.parse(r);

    expect(d.platform).toBe("ga4");
    expect(d.eventName).toBe("purchase");
    expect(d.meta.measurementId).toBe("G-ABC123");
  });

  it("decodes a page_view event and its standard params", () => {
    const r = G(
      "/g/collect",
      "v=2&tid=G-ABC123&cid=123.456&en=page_view&ep.source=home&epn.sessions=1"
    );
    const d = Ga4Parser.parse(r);

    expect(d.platform).toBe("ga4");
    expect(d.eventName).toBe("page_view");
    expect(d.meta.measurementId).toBe("G-ABC123");
    expect(d.meta.clientId).toBe("123.456");
    expect(d.meta.protocol).toBe("GA4 collect");
    expect(d.meta.version).toBe("2");

    // "source" is an auto-collected GA4 dimension, so it is routed to context.
    const source = d.contextParameters.find((p) => p.key === "ep.source");
    expect(source?.value).toBe("home");

    const sessions = d.standardParameters.find((p) => p.key === "epn.sessions");
    expect(sessions?.value).toBe(1);
    expect(sessions?.type).toBe("number");
  });

  it("decodes a custom event with context params", () => {
    const r = G(
      "/g/collect",
      "v=2&tid=G-ABC123&en=custom_event&ep.foo=bar&up.scroll=deep"
    );
    const d = Ga4Parser.parse(r);

    expect(d.eventName).toBe("custom_event");
    expect(d.standardParameters.some((p) => p.key === "ep.foo")).toBe(true);
    expect(d.contextParameters.some((p) => p.key === "up.scroll")).toBe(true);
  });

  it("decodes purchase with compressed pr# items", () => {
    const r = G(
      "/g/collect",
      "v=2&tid=G-ABC123&en=purchase&ep.transaction_id=TX1&epn.value=49.99&ep.currency=USD&pr1id=sku1&pr1nm=Shirt&pr1pr=24.99&pr1qt=2"
    );
    const d = Ga4Parser.parse(r);

    expect(d.eventName).toBe("purchase");
    expect(d.ecommerce).toBeDefined();
    expect(d.ecommerce!.transaction_id).toBe("TX1");
    expect(d.ecommerce!.value).toBe(49.99);
    expect(d.ecommerce!.currency).toBe("USD");
    expect(d.ecommerce!.items).toHaveLength(1);
    const item = d.ecommerce!.items[0]!;
    expect(item.item_id).toBe("sku1");
    expect(item.item_name).toBe("Shirt");
    expect(item.price).toBe(24.99);
    expect(item.quantity).toBe(2);
  });

  it("decodes add_to_cart with JSON ep.items", () => {
    const itemsJson = JSON.stringify([
      { item_id: "a1", item_name: "Alpha", price: 9.99, quantity: 2 },
    ]);
    const r = G(
      "/g/collect",
      `v=2&tid=G-ABC123&en=add_to_cart&ep.items=${encodeURIComponent(itemsJson)}`
    );
    const d = Ga4Parser.parse(r);

    expect(d.eventName).toBe("add_to_cart");
    expect(d.ecommerce!.items).toHaveLength(1);
    expect(d.ecommerce!.items[0]!.item_id).toBe("a1");
    expect(d.ecommerce!.items[0]!.price).toBe(9.99);
    expect(d.ecommerce!.items[0]!.quantity).toBe(2);
  });

  it("keeps item params out of the standard list", () => {
    const r = G(
      "/g/collect",
      "v=2&tid=G-ABC123&en=purchase&pr1id=sku1&pr1nm=Shirt"
    );
    const d = Ga4Parser.parse(r);
    expect(d.standardParameters.some((p) => p.key.startsWith("pr1"))).toBe(false);
    expect(d.ecommerce!.items[0]!.item_id).toBe("sku1");
  });

  it("falls back to a generic event name when missing", () => {
    const r = G("/g/collect", "v=2&tid=G-ABC123");
    expect(Ga4Parser.parse(r).eventName).toBe("unknown");
  });

  it("parses first-party Google Tag Gateway collect requests and attaches gateway metadata", () => {
    const r = rawRequest(
      "https://www.example.com/metrics/g/collect?v=2&tid=G-ABC123&en=page_view",
      { queryParams: queryParams("v=2&tid=G-ABC123&en=page_view") }
    );
    expect(Ga4Parser.canParse(r)).toBe(true);
    const d = Ga4Parser.parse(r);
    expect(d.platform).toBe("ga4");
    expect(d.eventName).toBe("page_view");
    expect(d.meta.measurementId).toBe("G-ABC123");
    expect(d.gateway).toEqual({
      kind: "google_tag_gateway",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });
  });

  it("decodes newline-delimited GA4 POST bodies", () => {
    const r = rawRequest(
      "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&cid=1.2",
      {
        method: "POST",
        queryParams: queryParams("v=2&tid=G-ABC123&cid=1.2"),
        bodyText:
          "en=purchase&ep.transaction_id=TX99&epn.value=120.5&pr1id=sku9&pr1pr=60.25&pr1qt=2\nen=user_engagement&_et=5000",
      }
    );
    const d = Ga4Parser.parse(r);
    expect(d.eventName).toBe("purchase");
    expect(d.meta.measurementId).toBe("G-ABC123");
    expect(d.ecommerce?.transaction_id).toBe("TX99");
    expect(d.ecommerce?.value).toBe(120.5);
    expect(d.ecommerce?.items[0]?.price).toBe(60.25);
    expect(d.ecommerce?.items[0]?.quantity).toBe(2);
  });
});