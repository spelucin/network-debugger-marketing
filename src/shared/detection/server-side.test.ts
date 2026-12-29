import { describe, expect, it } from "vitest";
import {
  detectServerSideUrl,
  detectSgtmProvider,
  mayNeedBodyInspection,
} from "./server-side";
import { detectGoogleTagGatewayUrl } from "./google-tag-gateway";
import { classifyBeacon, looksTracked } from "../trackers";
import { identifySdkScript } from "./script-loads";

describe("detectServerSideUrl", () => {
  it("detects root-mounted Server-Side GTM GA4, GTM loader, gtag, and Ads beacons", () => {
    const ga4 = detectServerSideUrl(
      "https://sgtm.atlas.example/g/collect?v=2&tid=G-9XK8MTQ3Q0&cid=1.2&en=purchase"
    );
    expect(ga4).toMatchObject({
      platform: "ga4",
      kind: "sgtm",
      badge: "sGTM",
      label: "Server-Side GTM",
      host: "sgtm.atlas.example",
      endpoint: "/g/collect",
    });

    const gtmLoader = detectServerSideUrl(
      "https://sgtm.atlas.example/gtm.js?id=GTM-N7Q3XK4"
    );
    expect(gtmLoader).toMatchObject({
      platform: "gtm",
      kind: "sgtm",
      badge: "sGTM",
      isLoader: true,
      scriptId: "GTM-N7Q3XK4",
    });
    expect(
      identifySdkScript("https://sgtm.atlas.example/gtm.js?id=GTM-N7Q3XK4", "script")
    ).toEqual({
      platform: "gtm",
      label: "Google Tag Manager (sGTM)",
      scriptId: "GTM-N7Q3XK4",
    });

    const stapeCustomLoader = detectServerSideUrl(
      "https://metrics.atlas.example/8f9a2b.js?id=GTM-CUSTOM1"
    );
    expect(stapeCustomLoader).toMatchObject({
      platform: "gtm",
      kind: "sgtm",
      isLoader: true,
      scriptId: "GTM-CUSTOM1",
    });

    const adsCcm = detectServerSideUrl(
      "https://sgtm.atlas.example/ccm/collect?tid=AW-123456&gtm=45He"
    );
    expect(adsCcm).toMatchObject({
      platform: "google_ads",
      kind: "sgtm",
      badge: "sGTM",
    });
  });

  it("identifies managed sGTM hosting providers and defers them out of GTG", () => {
    expect(detectSgtmProvider("gtm.stape.io")).toBe("Stape");
    expect(detectSgtmProvider("eu.taggrs.io")).toBe("TAGGRS");
    expect(detectSgtmProvider("ss.addingwell.com")).toBe("Addingwell");

    const stapeUrl =
      "https://container.stape.io/sub/g/collect?v=2&tid=G-ABC123&en=page_view";
    expect(detectGoogleTagGatewayUrl(stapeUrl)).toBeNull();
    expect(detectServerSideUrl(stapeUrl)).toMatchObject({
      platform: "ga4",
      kind: "sgtm",
      badge: "sGTM",
      provider: "Stape",
    });

    // Meanwhile path-prefixed first-party Google Tag Gateway stays GTG, not sGTM:
    const gtgUrl =
      "https://www.atlas.example/metrics/g/collect?v=2&tid=G-ABC123&en=page_view";
    expect(detectServerSideUrl(gtgUrl)).toBeNull();
    expect(detectGoogleTagGatewayUrl(gtgUrl)?.kind).toBe("ga4_collect");
  });

  it("detects Stape renamed GA4 collect paths on custom domains", () => {
    const renamed = detectServerSideUrl(
      "https://ss.atlas.example/data?v=2&tid=G-ABC123&cid=111.222&en=add_to_cart"
    );
    expect(renamed).toMatchObject({
      platform: "ga4",
      kind: "sgtm",
      badge: "sGTM",
      endpoint: "/data",
    });
  });

  it("detects direct CAPI, Events API, and GA4 Measurement Protocol endpoints", () => {
    expect(
      detectServerSideUrl("https://graph.facebook.com/v19.0/769864108293418/events")
    ).toMatchObject({
      platform: "meta",
      kind: "capi",
      badge: "CAPI",
      label: "Meta Conversions API",
    });

    expect(
      detectServerSideUrl(
        "https://business-api.tiktok.com/open_api/v1.3/pixel/track/"
      )
    ).toMatchObject({
      platform: "tiktok",
      kind: "capi",
      badge: "CAPI",
      label: "TikTok Events API",
    });

    expect(
      detectServerSideUrl("https://bzr.openai.com/v1/events?pid=oai_123")
    ).toMatchObject({
      platform: "openai_ads",
      kind: "capi",
      badge: "CAPI",
      label: "OpenAI Ads Conversions API",
    });

    expect(
      detectServerSideUrl(
        "https://www.google-analytics.com/mp/collect?measurement_id=G-ABC123&api_secret=sec"
      )
    ).toMatchObject({
      platform: "ga4",
      kind: "capi",
      badge: "MP",
      label: "GA4 Measurement Protocol",
    });
  });

  it("detects Meta Conversions API Gateway (CAPIG) /tr and /events payloads", () => {
    expect(
      detectServerSideUrl(
        "https://capig.atlas.example/tr/?id=769864108293418&ev=Purchase&dl=https%3A%2F%2Fatlas.example"
      )
    ).toMatchObject({
      platform: "meta",
      kind: "capi_gateway",
      badge: "CAPI",
      label: "Meta CAPI Gateway",
    });

    const capigBody = JSON.stringify({
      data: [
        {
          event_name: "Purchase",
          event_time: 1700000400,
          action_source: "website",
          custom_data: { value: 99, currency: "USD" },
        },
      ],
    });
    expect(mayNeedBodyInspection("https://capig.atlas.example/events", "POST")).toBe(true);
    expect(
      detectServerSideUrl("https://capig.atlas.example/events", capigBody)
    ).toMatchObject({
      platform: "meta",
      kind: "capi_gateway",
      badge: "CAPI",
    });
    expect(
      classifyBeacon("https://capig.atlas.example/events", capigBody)
    ).toBe("meta");
  });

  it("detects first-party Adobe, Segment, Amplitude, and Mixpanel collector proxies", () => {
    expect(
      detectServerSideUrl(
        "https://smetrics.atlas.example/b/ss/atlasprod/1/JS-2.25.0/s123?pageName=Home"
      )
    ).toMatchObject({
      platform: "adobe",
      kind: "first_party_proxy",
      badge: "1P",
      label: "Adobe First-Party Collection",
    });

    expect(
      detectServerSideUrl(
        "https://edge.atlas.example/ee/v2/interact?configId=cfg-99"
      )
    ).toMatchObject({
      platform: "adobe",
      kind: "first_party_proxy",
      badge: "1P",
      label: "Adobe First-Party Edge",
    });

    const segmentBody = JSON.stringify({
      type: "track",
      event: "Order Completed",
      anonymousId: "anon-1",
      messageId: "ajs-next-123",
      properties: { total: 42 },
    });
    expect(
      detectServerSideUrl("https://cdp.atlas.example/v1/t", segmentBody)
    ).toMatchObject({
      platform: "segment",
      kind: "first_party_proxy",
      badge: "1P",
    });

    const ampBody = JSON.stringify({
      api_key: "amp_key_123",
      events: [{ event_type: "Checkout Started", device_id: "dev-1" }],
    });
    expect(
      detectServerSideUrl("https://analytics.atlas.example/2/httpapi", ampBody)
    ).toMatchObject({
      platform: "amplitude",
      kind: "first_party_proxy",
      badge: "1P",
    });

    const mpPayload = btoa(
      JSON.stringify({ event: "Signed Up", properties: { token: "mp_tok_1" } })
    );
    expect(
      detectServerSideUrl(`https://mp.atlas.example/track/?data=${mpPayload}`)
    ).toMatchObject({
      platform: "mixpanel",
      kind: "first_party_proxy",
      badge: "1P",
    });
  });

  it("ignores ordinary first-party application API calls (zero false positives)", () => {
    expect(
      looksTracked(
        "https://www.atlas.example/api/checkout",
        JSON.stringify({ items: [{ id: 1 }], total: 50 })
      )
    ).toBe(false);
    expect(
      looksTracked(
        "https://www.atlas.example/events",
        JSON.stringify({ page: 1, filter: "upcoming_concerts" })
      )
    ).toBe(false);
    expect(
      looksTracked(
        "https://www.atlas.example/v1/t",
        JSON.stringify({ query: "shoes" })
      )
    ).toBe(false);
  });
});
