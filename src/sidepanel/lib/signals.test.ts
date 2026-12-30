import { describe, expect, it } from "vitest";
import type { MarketingRequest } from "../../core/types";
import { rawRequest } from "../../test/fixtures";
import {
  formatConsentBadgeLabel,
  formatConsentTitle,
  formatGtmMethodLabel,
  formatGtmTitle,
  formatServerSideEndpoint,
  formatServerSideTitle,
  getDeduplicationEventId,
  isConsentRequest,
  isEcommerceRequest,
  isGatewayRequest,
  isGtmRequest,
  isServerSideRequest,
} from "./signals";

function buildReq(overrides: Partial<MarketingRequest>): MarketingRequest {
  const base = rawRequest("https://example.com/collect", { tabId: 1 });
  return {
    ...base,
    platform: "meta",
    eventName: "Purchase",
    unknown: false,
    ...overrides,
  };
}

describe("signals helpers", () => {
  it("classifies server-side, GTG, and ecommerce requests accurately", () => {
    const ssReq = buildReq({
      platform: "ga4",
      serverSide: {
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host: "sgtm.atlas.example",
        endpoint: "/g/collect",
        provider: "Stape",
      },
    });
    expect(isServerSideRequest(ssReq)).toBe(true);
    expect(isGatewayRequest(ssReq)).toBe(false);
    expect(formatServerSideTitle(ssReq.serverSide!)).toBe("Server-Side GTM · Stape");
    expect(formatServerSideEndpoint(ssReq.serverSide!)).toBe(
      "sgtm.atlas.example/g/collect"
    );

    const gtgReq = buildReq({
      platform: "ga4",
      eventName: "page_view",
      gateway: {
        kind: "google_tag_gateway",
        host: "www.atlas.example",
        pathPrefix: "/metrics",
      },
    });
    expect(isGatewayRequest(gtgReq)).toBe(true);
    expect(isServerSideRequest(gtgReq)).toBe(false);
    expect(isEcommerceRequest(gtgReq)).toBe(false);

    const viewItemReq = buildReq({
      platform: "ga4",
      eventName: "view_item",
      decoded: {
        platform: "ga4",
        eventName: "view_item",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        ecommerce: { items: [{ item_id: "SKU-1", item_name: "Hat" }] },
        meta: {},
      },
    });
    expect(isEcommerceRequest(viewItemReq)).toBe(true);
  });

  it("surfaces CAPI deduplication event_id on client-side pixel hits only", () => {
    const clientMeta = buildReq({
      platform: "meta",
      eventName: "Purchase",
      decoded: {
        platform: "meta",
        eventName: "Purchase",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: { pixelId: "123", eventId: "PRCH-20911" },
      },
    });
    expect(getDeduplicationEventId(clientMeta)).toBe("PRCH-20911");

    // Server-side CAPI hit itself is already the server event, not a client dedup clue
    const serverMeta = buildReq({
      ...clientMeta,
      serverSide: {
        kind: "capi",
        badge: "CAPI",
        label: "Meta Conversions API",
        host: "graph.facebook.com",
        endpoint: "/v19.0/123/events",
      },
    });
    expect(getDeduplicationEventId(serverMeta)).toBeUndefined();

    // Non-event SDK/config hits do not surface dedup IDs
    const sdkLoad = buildReq({
      platform: "meta",
      eventName: "SDK Load",
      decoded: {
        platform: "meta",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: { eventId: "ignore-me" },
      },
    });
    expect(getDeduplicationEventId(sdkLoad)).toBeUndefined();
  });

  it("formats GTM origin and Consent Mode badges, titles, and self-suppression", () => {
    const gtmMeta = buildReq({
      platform: "meta",
      eventName: "Purchase",
      gtm: { method: "stack", containerId: "GTM-N7Q3XK4" },
    });
    expect(isGtmRequest(gtmMeta)).toBe(true);
    expect(formatGtmTitle(gtmMeta.gtm!)).toBe(
      "Sent via Google Tag Manager · GTM-N7Q3XK4"
    );
    expect(formatGtmMethodLabel("sdk")).toBe("GTM-loaded SDK");

    // GTM's own Container Load row is not badged as a downstream GTM request
    const gtmOwn = buildReq({
      platform: "gtm",
      eventName: "Container Load",
      gtm: { method: "parameter", containerId: "GTM-N7Q3XK4" },
    });
    expect(isGtmRequest(gtmOwn)).toBe(false);

    const consentReq = buildReq({
      platform: "ga4",
      eventName: "page_view",
      consent: {
        protocol: "Google Consent Mode v2",
        overall: "partial",
        cookielessPing: true,
        signals: [
          { key: "ad_storage", label: "Ad Storage", status: "denied", origin: "default" },
          {
            key: "analytics_storage",
            label: "Analytics Storage",
            status: "granted",
            origin: "updated",
          },
        ],
      },
    });
    expect(isConsentRequest(consentReq)).toBe(true);
    expect(formatConsentBadgeLabel(consentReq.consent!)).toBe("Consent ◐");
    expect(formatConsentTitle(consentReq.consent!)).toContain("cookieless ping");
  });
});
