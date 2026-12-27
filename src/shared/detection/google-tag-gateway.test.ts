import { describe, expect, it } from "vitest";
import {
  detectGoogleTagGateway,
  detectGoogleTagGatewayUrl,
  toGatewayInfo,
} from "./google-tag-gateway";

describe("detectGoogleTagGateway", () => {
  it("detects first-party GA4 collect requests and extracts pathPrefix", () => {
    const hit = detectGoogleTagGatewayUrl(
      "https://www.example.com/metrics/g/collect?v=2&tid=G-ABC12345&en=page_view"
    );
    expect(hit).toEqual({
      kind: "ga4_collect",
      platform: "ga4",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });
    expect(toGatewayInfo(hit!)).toEqual({
      kind: "google_tag_gateway",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });
  });

  it("detects nested custom path prefixes and rejects root mounts", () => {
    expect(
      detectGoogleTagGatewayUrl(
        "https://shop.example.com/custom/analytics/gtag/js?id=G-XYZ999"
      )
    ).toEqual({
      kind: "gtag_loader",
      platform: "ga4",
      host: "shop.example.com",
      pathPrefix: "/custom/analytics",
      scriptId: "G-XYZ999",
    });

    expect(
      detectGoogleTagGatewayUrl(
        "https://metrics.example.com/g/collect?v=2&tid=G-ROOT123"
      )
    ).toBeNull();
  });

  it("detects GTM and Google Ads loaders on first-party paths", () => {
    expect(
      detectGoogleTagGatewayUrl(
        "https://www.example.com/metrics/gtm.js?id=GTM-ABC123"
      )
    ).toEqual({
      kind: "gtm_loader",
      platform: "gtm",
      host: "www.example.com",
      pathPrefix: "/metrics",
      scriptId: "GTM-ABC123",
    });

    expect(
      detectGoogleTagGatewayUrl(
        "https://www.example.com/metrics/gtag/js?id=AW-123456789"
      )
    ).toEqual({
      kind: "gtag_loader",
      platform: "google_ads",
      host: "www.example.com",
      pathPrefix: "/metrics",
      scriptId: "AW-123456789",
    });
  });

  it("detects Google Ads consent-mode and pagead beacons on first-party paths", () => {
    expect(
      detectGoogleTagGatewayUrl(
        "https://www.example.com/metrics/ccm/collect?gtm=45He68j1&auid=123.456"
      )
    ).toEqual({
      kind: "ads_collect",
      platform: "google_ads",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });

    expect(
      detectGoogleTagGatewayUrl(
        "https://www.example.com/metrics/pagead/conversion/123456789/?gtm=45He68j1"
      )
    ).toEqual({
      kind: "ads_collect",
      platform: "google_ads",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });
  });

  it("ignores standard Google third-party hosts", () => {
    expect(
      detectGoogleTagGateway(
        new URL("https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123")
      )
    ).toBeNull();
    expect(
      detectGoogleTagGateway(
        new URL("https://region1.analytics.google.com/g/collect?v=2&tid=G-ABC123")
      )
    ).toBeNull();
    expect(
      detectGoogleTagGateway(
        new URL("https://www.googletagmanager.com/gtm.js?id=GTM-ABC123")
      )
    ).toBeNull();
    expect(
      detectGoogleTagGateway(
        new URL("https://ad.doubleclick.net/ccm/s/collect?gtm=45He68j1")
      )
    ).toBeNull();
  });

  it("rejects unrelated first-party endpoints to avoid false positives", () => {
    expect(detectGoogleTagGatewayUrl("https://example.com/api/collect")).toBeNull();
    expect(detectGoogleTagGatewayUrl("https://example.com/metrics")).toBeNull();
    expect(
      detectGoogleTagGatewayUrl("https://example.com/static/gtm.js")
    ).toBeNull();
    expect(
      detectGoogleTagGatewayUrl("https://example.com/metrics/g/collect")
    ).toBeNull();
    expect(
      detectGoogleTagGatewayUrl("https://example.com/pagead/conversion/?ev=conversion")
    ).toBeNull();
  });

  it("detects GA4 collect with v=2 and en/gtm even without tid", () => {
    expect(
      detectGoogleTagGatewayUrl(
        "https://www.example.com/gtg/g/collect?v=2&gtm=45He68j1&en=purchase"
      )
    ).toEqual({
      kind: "ga4_collect",
      platform: "ga4",
      host: "www.example.com",
      pathPrefix: "/gtg",
    });
  });
});
