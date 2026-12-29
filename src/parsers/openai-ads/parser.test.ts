import { describe, expect, it } from "vitest";
import { OpenAiAdsParser, minorUnitsToMajor } from "./parser";
import { queryParams, rawRequest } from "../../test/fixtures";

describe("OpenAiAdsParser.canParse", () => {
  it("accepts bzr.openai.com and bzrcdn.openai.com", () => {
    expect(
      OpenAiAdsParser.canParse(rawRequest("https://bzrcdn.openai.com/sdk/oaiq.min.js"))
    ).toBe(true);
    expect(
      OpenAiAdsParser.canParse(rawRequest("https://bzr.openai.com/v1/sdk/events?pid=px_123"))
    ).toBe(true);
    expect(
      OpenAiAdsParser.canParse(rawRequest("https://bzr.openai.com/v1/events?pid=px_123"))
    ).toBe(true);
  });

  it("rejects non-advertising OpenAI and ChatGPT hosts", () => {
    expect(
      OpenAiAdsParser.canParse(rawRequest("https://api.openai.com/v1/responses"))
    ).toBe(false);
    expect(
      OpenAiAdsParser.canParse(rawRequest("https://chatgpt.com/c/123"))
    ).toBe(false);
    expect(
      OpenAiAdsParser.canParse(rawRequest("https://openai.com/index/"))
    ).toBe(false);
  });
});

describe("minorUnitsToMajor", () => {
  it("converts 2-decimal, 0-decimal, and 3-decimal ISO 4217 currencies", () => {
    expect(minorUnitsToMajor(12999, "USD")).toBe(129.99);
    expect(minorUnitsToMajor(8900, "EUR")).toBe(89);
    expect(minorUnitsToMajor(1500, "JPY")).toBe(1500);
    expect(minorUnitsToMajor(12500, "KWD")).toBe(12.5);
  });
});

describe("OpenAiAdsParser.parse", () => {
  it("decodes the oaiq SDK loader script", () => {
    const d = OpenAiAdsParser.parse(
      rawRequest("https://bzrcdn.openai.com/sdk/oaiq.min.js")
    );
    expect(d.platform).toBe("openai_ads");
    expect(d.eventName).toBe("SDK Load");
    expect(d.meta.protocol).toBe("OpenAI Ads SDK (oaiq)");
  });

  it("decodes a browser oaiq order_created event with minor-unit amount, contents, and oppref", () => {
    const body = {
      pid: "px_998877",
      event: "order_created",
      event_id: "ord_98412",
      oppref: "gAAAAAb123xyz",
      data: {
        type: "contents",
        amount: 12999,
        currency: "usd",
        contents: [
          {
            id: "SKU-9921",
            name: "Ergonomic Office Chair Pro",
            content_type: "product",
            quantity: 1,
            amount: 12999,
          },
        ],
      },
      user: {
        emails_sha256: ["b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514"],
        countries: ["US"],
      },
    };

    const d = OpenAiAdsParser.parse(
      rawRequest("https://bzr.openai.com/v1/sdk/events", {
        method: "POST",
        body,
      })
    );

    expect(d.platform).toBe("openai_ads");
    expect(d.eventName).toBe("order_created");
    expect(d.meta.pixelId).toBe("px_998877");
    expect(d.meta.eventId).toBe("ord_98412");
    expect(d.ecommerce).toEqual({
      items: [
        {
          item_id: "SKU-9921",
          item_name: "Ergonomic Office Chair Pro",
          category: "product",
          quantity: 1,
          price: 129.99,
        },
      ],
      value: 129.99,
      currency: "USD",
      transaction_id: "ord_98412",
      isPurchase: true,
    });
    expect(
      d.contextParameters.some((p) => p.key === "oppref" && p.value === "gAAAAAb123xyz")
    ).toBe(true);
    expect(
      d.contextParameters.some((p) => p.key === "user[emails_sha256]")
    ).toBe(true);
  });

  it("decodes noscript 1x1 image GET beacons with bracketed query parameters", () => {
    const qs =
      "pid=px_shop1&event=checkout_started&data[type]=contents&data[amount]=4950&data[currency]=USD&oppref=ref_abc";
    const d = OpenAiAdsParser.parse(
      rawRequest(`https://bzr.openai.com/v1/sdk/events?${qs}`, {
        queryParams: queryParams(qs),
      })
    );

    expect(d.eventName).toBe("checkout_started");
    expect(d.meta.pixelId).toBe("px_shop1");
    expect(d.ecommerce?.value).toBe(49.5);
    expect(d.ecommerce?.currency).toBe("USD");
    expect(d.standardParameters.some((p) => p.key === "type" && p.value === "contents")).toBe(true);
  });

  it("unwraps custom events to custom_event_name", () => {
    const d = OpenAiAdsParser.parse(
      rawRequest("https://bzr.openai.com/v1/sdk/events?pid=px_1", {
        method: "POST",
        queryParams: queryParams("pid=px_1"),
        body: {
          event: "custom",
          data: {
            type: "custom",
            custom_event_name: "demo_booked",
            plan_tier: "enterprise",
          },
        },
      })
    );

    expect(d.eventName).toBe("demo_booked");
    expect(
      d.customParameters.some((p) => p.key === "plan_tier" && p.value === "enterprise")
    ).toBe(true);
  });

  it("decodes server-side Conversions API batches", () => {
    const d = OpenAiAdsParser.parse(
      rawRequest("https://bzr.openai.com/v1/events?pid=px_capi_1", {
        method: "POST",
        queryParams: queryParams("pid=px_capi_1"),
        body: {
          validate_only: false,
          events: [
            {
              event_name: "subscription_created",
              event_time: 1717000000,
              event_id: "sub_001",
              action_source: "website",
              oppref: "tok_77",
              user: { email: ["hashed_em"] },
              data: {
                type: "plan_enrollment",
                amount: 2000,
                currency: "USD",
              },
            },
          ],
        },
      })
    );

    expect(d.eventName).toBe("subscription_created");
    expect(d.meta.pixelId).toBe("px_capi_1");
    expect(d.meta.protocol).toBe("OpenAI Ads Conversions API");
    expect(d.ecommerce?.value).toBe(20);
    expect(
      d.contextParameters.some((p) => p.key === "validate_only" && p.value === false)
    ).toBe(true);
  });
});
