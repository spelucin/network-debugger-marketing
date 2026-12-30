import { describe, expect, it } from "vitest";
import type { MarketingRequest } from "../../core/types";
import { rawRequest } from "../../test/fixtures";
import {
  filterByTab,
  filterRequests,
  hasActiveFilters,
  PURCHASE_EVENT_FILTER,
} from "./filters";

function req(tabId: number | undefined, eventName = "purchase"): MarketingRequest {
  const base = rawRequest("https://example.com/g/collect", { tabId });
  return {
    ...base,
    platform: "ga4",
    eventName,
    unknown: false,
  };
}

describe("filterByTab", () => {
  it("returns only requests matching the active tab", () => {
    const list = [req(1), req(2), req(3)];
    expect(filterByTab(list, 2)).toHaveLength(1);
    expect(filterByTab(list, 2)[0]!.tabId).toBe(2);
  });

  it("excludes requests with no tabId", () => {
    const list = [req(undefined), req(5)];
    expect(filterByTab(list, 5)).toHaveLength(1);
    expect(filterByTab(list, 5)[0]!.tabId).toBe(5);
  });

  it("shows all requests when the active tab is unknown (safe fallback)", () => {
    const list = [req(1), req(2), req(undefined)];
    expect(filterByTab(list, undefined)).toEqual(list);
  });

  it("never mutates the source list", () => {
    const list = [req(1), req(2), req(2)];
    const snapshot = [...list];
    filterByTab(list, 2);
    expect(list).toEqual(snapshot);
    expect(list).toHaveLength(3);
  });

  it("preserves history across tab switches", () => {
    const list = [req(1, "page_view"), req(2, "add_to_cart"), req(1, "purchase")];
    const tab1 = filterByTab(list, 1);
    const tab2 = filterByTab(list, 2);
    const tab1Again = filterByTab(list, 1);

    expect(tab1.map((r) => r.eventName)).toEqual(["page_view", "purchase"]);
    expect(tab2.map((r) => r.eventName)).toEqual(["add_to_cart"]);
    expect(tab1Again).toEqual(tab1);
    expect(list).toHaveLength(3);
  });
});

describe("filterRequests & hasActiveFilters", () => {
  it("supports filtering specifically to unknown platform requests", () => {
    const known = req(1, "page_view");
    const unknownReq: MarketingRequest = {
      ...rawRequest("https://example.com/custom-beacon", { tabId: 1 }),
      platform: "unknown",
      unknown: true,
    };
    const filtered = filterRequests([known, unknownReq], {
      platform: "unknown",
      event: "",
      query: "",
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.unknown).toBe(true);
    expect(hasActiveFilters({ platform: "unknown", event: "", query: "" })).toBe(true);
    expect(hasActiveFilters({ platform: "all", event: "", query: "" })).toBe(false);
  });

  it("filters purchases across multiple platforms with PURCHASE_EVENT_FILTER", () => {
    const ga4Purchase = req(1, "purchase");
    const tiktokPurchase: MarketingRequest = {
      ...req(1, "CompletePayment"),
      platform: "tiktok",
    };
    const openaiPurchase: MarketingRequest = {
      ...req(1, "order_created"),
      platform: "openai_ads",
    };
    const pageView = req(1, "page_view");

    const filtered = filterRequests(
      [ga4Purchase, tiktokPurchase, openaiPurchase, pageView],
      { platform: "all", event: PURCHASE_EVENT_FILTER, query: "" }
    );
    expect(filtered.map((r) => r.eventName)).toEqual([
      "purchase",
      "CompletePayment",
      "order_created",
    ]);
  });

  it("filters by signal pills (purchase, ecommerce, server_side, gtg) and searches server-side/dedup metadata", () => {
    const sgtmPurchase: MarketingRequest = {
      ...req(1, "purchase"),
      serverSide: {
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host: "sgtm.atlas.example",
        endpoint: "/g/collect",
        provider: "Stape",
      },
    };
    const gtgCheckout: MarketingRequest = {
      ...req(1, "begin_checkout"),
      gateway: {
        kind: "google_tag_gateway",
        host: "atlas.example",
        pathPrefix: "/metrics",
      },
      decoded: {
        platform: "ga4",
        eventName: "begin_checkout",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        ecommerce: { items: [{ item_id: "SKU-1" }], value: 49.5 },
        meta: {},
      },
    };
    const plainPageView = req(1, "page_view");
    const all = [sgtmPurchase, gtgCheckout, plainPageView];

    expect(
      filterRequests(all, { platform: "all", event: "", query: "", signal: "purchase" })
    ).toEqual([sgtmPurchase]);
    expect(
      filterRequests(all, { platform: "all", event: "", query: "", signal: "ecommerce" })
    ).toEqual([sgtmPurchase, gtgCheckout]);
    expect(
      filterRequests(all, { platform: "all", event: "", query: "", signal: "server_side" })
    ).toEqual([sgtmPurchase]);
    expect(
      filterRequests(all, { platform: "all", event: "", query: "", signal: "gtg" })
    ).toEqual([gtgCheckout]);
    expect(
      filterRequests(all, { platform: "all", event: "", query: "stape" })
    ).toEqual([sgtmPurchase]);
    expect(
      hasActiveFilters({ platform: "all", event: "", query: "", signal: "server_side" })
    ).toBe(true);
  });

  it("filters by gtm and consent signal pills and searches GTM container IDs and consent states", () => {
    const gtmAndConsentHit: MarketingRequest = {
      ...req(1, "page_view"),
      gtm: { method: "stack", containerId: "GTM-K9X2L1" },
      consent: {
        protocol: "Google Consent Mode v2",
        overall: "denied",
        cookielessPing: true,
        signals: [
          { key: "ad_storage", label: "Ad Storage", status: "denied", origin: "default" },
          {
            key: "analytics_storage",
            label: "Analytics Storage",
            status: "denied",
            origin: "default",
          },
        ],
        raw: { gcs: "G100", dma: true },
      },
    };
    const directMetaHit: MarketingRequest = {
      ...req(1, "PageView"),
      platform: "meta",
    };
    const list = [gtmAndConsentHit, directMetaHit];

    expect(
      filterRequests(list, { platform: "all", event: "", query: "", signal: "gtm" })
    ).toEqual([gtmAndConsentHit]);
    expect(
      filterRequests(list, { platform: "all", event: "", query: "", signal: "consent" })
    ).toEqual([gtmAndConsentHit]);
    expect(
      filterRequests(list, { platform: "all", event: "", query: "GTM-K9X2L1" })
    ).toEqual([gtmAndConsentHit]);
    expect(
      filterRequests(list, { platform: "all", event: "", query: "cookieless" })
    ).toEqual([gtmAndConsentHit]);
    expect(
      filterRequests(list, { platform: "all", event: "", query: "ad_storage:denied" })
    ).toEqual([gtmAndConsentHit]);
  });
});