import { describe, expect, it } from "vitest";
import { AdobeParser } from "./parser";
import { queryParams, rawRequest } from "../../test/fixtures";

describe("AdobeParser", () => {
  it("accepts AppMeasurement, Web SDK Edge, Target, Demdex, and Launch hosts", () => {
    expect(AdobeParser.canParse(rawRequest("https://example.sc.omtrdc.net/b/ss/rsid1/1/JS-2.22.0/s123"))).toBe(true);
    expect(AdobeParser.canParse(rawRequest("https://metrics.2o7.net/b/ss/rsid1/1/H.27"))).toBe(true);
    expect(AdobeParser.canParse(rawRequest("https://edge.adobedc.net/ee/v1/interact?configId=cfg-1"))).toBe(true);
    expect(AdobeParser.canParse(rawRequest("https://client.tt.omtrdc.net/rest/v1/delivery?client=acme"))).toBe(true);
    expect(AdobeParser.canParse(rawRequest("https://dpm.demdex.net/id?d_orgid=ORG@AdobeOrg"))).toBe(true);
    expect(AdobeParser.canParse(rawRequest("https://assets.adobedtm.com/launch-EN123.min.js"))).toBe(true);
    expect(AdobeParser.canParse(rawRequest("https://example.com/b/ss/rsid1/1"))).toBe(false);
  });

  it("decodes AppMeasurement hits with RSID, Props, eVars, and products", () => {
    const qs =
      "pageName=Checkout&events=purchase&products=Shoes%3BRunner%3B2%3B180.00&purchaseID=ORD-1&cc=USD&c1=web&v5=logged_in";
    const d = AdobeParser.parse(
      rawRequest(`https://acme.sc.omtrdc.net/b/ss/acmeprod/1/JS-2.25.0/s99?${qs}`, {
        queryParams: queryParams(qs),
      })
    );
    expect(d.platform).toBe("adobe");
    expect(d.eventName).toBe("PageView");
    expect(d.meta.projectId).toBe("acmeprod");
    expect(d.customParameters.find((p) => p.key === "c1")?.label).toBe("Prop 1");
    expect(d.customParameters.find((p) => p.key === "v5")?.label).toBe("eVar 5");
    expect(d.ecommerce?.transaction_id).toBe("ORD-1");
    expect(d.ecommerce?.value).toBe(180);
    expect(d.ecommerce?.isPurchase).toBe(true);
    expect(d.ecommerce?.items[0]).toMatchObject({
      item_name: "Runner",
      category: "Shoes",
      quantity: 2,
      price: 90,
    });
  });

  it("decodes AEP Web SDK Edge Network interact events", () => {
    const d = AdobeParser.parse(
      rawRequest("https://edge.adobedc.net/ee/v2/interact?configId=ds-123", {
        method: "POST",
        queryParams: queryParams("configId=ds-123"),
        body: {
          events: [
            {
              xdm: {
                eventType: "commerce.purchases",
                commerce: {
                  order: {
                    purchaseID: "AEP-42",
                    priceTotal: 145,
                    currencyCode: "usd",
                  },
                },
                productListItems: [
                  { SKU: "SKU-7", name: "Backpack", quantity: 1, priceTotal: 145 },
                ],
                web: { webPageDetails: { name: "Order Confirmation" } },
              },
              data: { promoCode: "SAVE10" },
            },
          ],
        },
      })
    );
    expect(d.eventName).toBe("commerce.purchases");
    expect(d.meta.projectId).toBe("ds-123");
    expect(d.customParameters.some((p) => p.key === "promoCode" && p.value === "SAVE10")).toBe(true);
    expect(d.ecommerce).toEqual({
      items: [
        {
          item_id: "SKU-7",
          item_name: "Backpack",
          price: 145,
          quantity: 1,
          currency: undefined,
        },
      ],
      value: 145,
      currency: "USD",
      transaction_id: "AEP-42",
      isPurchase: true,
    });
  });

  it("decodes first-party CNAME AppMeasurement and first-party Edge domains as serverSide 1P", () => {
    const cnameReq = rawRequest(
      "https://smetrics.atlas.example/b/ss/atlasprod/1/JS-2.25.0/s99?pageName=Home",
      { queryParams: queryParams("pageName=Home") }
    );
    expect(AdobeParser.canParse(cnameReq)).toBe(true);
    const cnameDecoded = AdobeParser.parse(cnameReq);
    expect(cnameDecoded.serverSide).toMatchObject({
      kind: "first_party_proxy",
      badge: "1P",
      label: "Adobe First-Party Collection",
      host: "smetrics.atlas.example",
    });

    const edge1pReq = rawRequest(
      "https://edge.atlas.example/ee/v2/interact?configId=ds-1p",
      {
        method: "POST",
        queryParams: queryParams("configId=ds-1p"),
        body: { events: [{ xdm: { eventType: "web.webpagedetails.pageViews" } }] },
      }
    );
    expect(AdobeParser.canParse(edge1pReq)).toBe(true);
    const edge1pDecoded = AdobeParser.parse(edge1pReq);
    expect(edge1pDecoded.eventName).toBe("web.webpagedetails.pageViews");
    expect(edge1pDecoded.serverSide).toMatchObject({
      kind: "first_party_proxy",
      badge: "1P",
      label: "Adobe First-Party Edge",
      host: "edge.atlas.example",
    });
  });
});
