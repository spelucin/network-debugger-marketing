import { describe, expect, it } from "vitest";
import { GtmParser } from "./parser";
import { queryParams, rawRequest } from "../../test/fixtures";

const req = (url: string) =>
  rawRequest(url, { queryParams: queryParams(new URL(url).search) });

describe("GtmParser", () => {
  it("accepts gtm.js and gtag/js loaders on googletagmanager.com", () => {
    expect(
      GtmParser.canParse(req("https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"))
    ).toBe(true);
    expect(
      GtmParser.canParse(req("https://www.googletagmanager.com/gtag/js?id=G-XYZ789"))
    ).toBe(true);
  });

  it("defers AW- gtag/destination requests to GoogleAdsParser", () => {
    expect(
      GtmParser.canParse(
        req("https://www.googletagmanager.com/gtag/destination?id=AW-123456")
      )
    ).toBe(false);
    expect(
      GtmParser.canParse(
        req("https://www.googletagmanager.com/gtag/destination?id=G-ABC123")
      )
    ).toBe(true);
  });

  it("decodes standard and Google Tag Gateway container loads", () => {
    const direct = GtmParser.parse(
      req("https://www.googletagmanager.com/gtm.js?id=GTM-ABC123&l=dataLayer")
    );
    expect(direct.platform).toBe("gtm");
    expect(direct.eventName).toBe("Container Load");
    expect(direct.meta.projectId).toBe("GTM-ABC123");
    expect(direct.gateway).toBeUndefined();

    const proxied = GtmParser.parse(
      req("https://www.example.com/metrics/gtm.js?id=GTM-GTG999")
    );
    expect(GtmParser.canParse(req("https://www.example.com/metrics/gtm.js?id=GTM-GTG999"))).toBe(true);
    expect(proxied.eventName).toBe("Container Load");
    expect(proxied.meta.projectId).toBe("GTM-GTG999");
    expect(proxied.gateway).toEqual({
      kind: "google_tag_gateway",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });
  });
});
