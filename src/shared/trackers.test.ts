import { describe, expect, it } from "vitest";
import { classifyBeacon, looksTracked } from "./trackers";

describe("looksTracked", () => {
  const positive = [
    "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC",
    "https://region1.google-analytics.com/g/collect",
    "https://google-analytics.com/",
    "https://www.googletagmanager.com/gtm.js?id=GTM-X",
    "https://www.facebook.com/tr/?id=1&ev=PageView",
    "https://www.facebook.net/tr?ev=x",
    "https://connect.facebook.net/signals/config/123?v=2",
    // SDK loader + plugins + CAPI must all classify as meta.
    "https://connect.facebook.net/en_US/fbevents.js",
    "https://connect.facebook.net/en_GB/fbevents.js",
    "https://connect.facebook.net/signals/plugins/inferredEvents.js",
    "https://connect.facebook.net/signals/plugins/identity.js",
    "https://graph.facebook.com/v19.0/1234567890/events",
    "https://graph.facebook.com/1234567890/events",
    "https://analytics.tiktok.com/api/v2/pixel/track",
    "https://analytics.tiktok.com/i18n/pixel/config",
    "https://www.clarity.ms/tag/abc",
    "https://www.googleadservices.com/pagead/conversion/123",
    "https://ads.doubleclick.net/ddm/activity/x",
    "https://adservice.google.com/ddm/activity/x",
  ];

  const negative = [
    "https://example.com/google-analytics.com/fake",
    "https://www.facebook.com/profile?id=1",
    "https://analytics.tiktok.com/other/path",
    "https://clarity.ms.example.com/decoy",
    "https://graph.example.com/12345/events",
    "ftp://www.google-analytics.com/g/collect",
    "not a url at all",
    "",
  ];

  it.each(positive)("matches %s", (url) => {
    expect(looksTracked(url)).toBe(true);
  });

  it.each(negative)("rejects %s", (url) => {
    expect(looksTracked(url)).toBe(false);
  });
});

describe("new-platform beacon rules", () => {
  const byPlatform: Array<[string, string[]]> = [
    [
      "linkedin",
      [
        "https://px.ads.linkedin.com/collect/?pid=123",
        "https://snap.licdn.com/li.lms/insight/123",
      ],
    ],
    ["pinterest", ["https://ct.pinterest.com/ct.html", "https://s.pinimg.com/ct/core/123"]],
    ["reddit", ["https://ads.reddit.com/tpm", "https://alb.reddit.com/snoo.gif"]],
    ["twitter", ["https://static.ads-twitter.com/uwt.js", "https://t.co/i/adsct?txn_id=1"]],
    ["snapchat", ["https://tr.snapchat.com/config/xyz", "https://sc-static.net/scevent-e9/v3"]],
    ["amplitude", ["https://api.amplitude.com/2/httpapi", "https://cdn.amplitude.com/libs/analytics-browser-2.0.0-min.js.gz"]],
    ["mixpanel", ["https://api.mixpanel.com/track/?data=abc", "https://cdn.mxpnl.com/libs/mixpanel-2-latest.min.js"]],
    ["heap", ["https://heapanalytics.com/h/t.gif", "https://cdn.heapanalytics.com/js/heap-123.js"]],
    ["criteo", ["https://static.criteo.net/js/ld/publishertag.js", "https://sslwidget.criteo.com/event?a=123"]],
    ["bing", ["https://bat.bing.com/bat.js", "https://bat.r.msn.com/action-uet/123"]],
    ["hotjar", ["https://script.hotjar.com/modules.xyz.js", "https://insights.hotjar.com/s/123.json"]],
    ["hubspot", ["https://js.hs-scripts.com/123.js", "https://track.hubspot.com/__ptq.gif?k=1"]],
    [
      "openai_ads",
      [
        "https://bzrcdn.openai.com/sdk/oaiq.min.js",
        "https://bzr.openai.com/v1/sdk/events?pid=px_123&event=page_viewed",
        "https://bzr.openai.com/v1/events?pid=px_123",
      ],
    ],
    [
      "adobe",
      [
        "https://acme.sc.omtrdc.net/b/ss/rsid/1/JS-2.0/s1",
        "https://metrics.2o7.net/b/ss/rsid/1/H.27",
        "https://client.tt.omtrdc.net/rest/v1/delivery?client=acme",
        "https://edge.adobedc.net/ee/v1/interact?configId=1",
      ],
    ],
    // Self-hosted Matomo on an arbitrary domain + Matomo Cloud.
    ["matomo", ["https://stats.example.org/matomo.php?idsite=1&rec=1", "https://client.matomo.cloud/matomo.php?idsite=1"]],
  ];

  it.each(byPlatform)("classifies %s endpoints", (platform, urls) => {
    for (const url of urls) {
      expect(classifyBeacon(url)).toBe(platform);
    }
  });

  it("classifies piwik.php paths as matomo", () => {
    expect(classifyBeacon("https://analytics.customer.com/piwik.php?idsite=2")).toBe("matomo");
  });

  it("splits stats.g.doubleclick.net by path between GA4 and Ads", () => {
    expect(classifyBeacon("https://stats.g.doubleclick.net/g/collect?v=2&tid=G-ABC")).toBe("ga4");
    expect(classifyBeacon("https://stats.g.doubleclick.net/r/collect?v=1")).toBe("google_ads");
    expect(classifyBeacon("https://stats.g.doubleclick.net/j/collect?v=1")).toBe("google_ads");
  });

  it("splits google-analytics.com /j/collect by payload between UA and GA4", () => {
    expect(
      classifyBeacon("https://www.google-analytics.com/j/collect?v=1&t=pageview&tid=UA-29179243-2")
    ).toBe("universal_analytics");
    expect(
      classifyBeacon("https://www.google-analytics.com/collect?v=1&tid=UA-29179243-2")
    ).toBe("universal_analytics");
    expect(
      classifyBeacon("https://www.google-analytics.com/batch?v=1&tid=UA-29179243-2")
    ).toBe("universal_analytics");
    expect(
      classifyBeacon("https://www.google-analytics.com/j/collect?v=2&tid=G-ABC&en=page_view")
    ).toBe("ga4");
    expect(
      classifyBeacon("https://www.google-analytics.com/g/collect?v=2&tid=G-ABC&en=page_view")
    ).toBe("ga4");
  });

  it("does not treat lookalike paths on unrelated domains as beacons", () => {
    expect(looksTracked("https://example.com/en/matomo-guide")).toBe(false);
    expect(looksTracked("https://example.com/downloads/piwik.php.backup")).toBe(false);
    expect(looksTracked("https://api.openai.com/v1/responses")).toBe(false);
    expect(looksTracked("https://chatgpt.com/c/123")).toBe(false);
  });

  it("classifies first-party Google Tag Gateway URLs", () => {
    expect(
      classifyBeacon("https://www.example.com/metrics/g/collect?v=2&tid=G-ABC123&en=page_view")
    ).toBe("ga4");
    expect(
      classifyBeacon("https://www.example.com/metrics/gtm.js?id=GTM-ABC123")
    ).toBe("gtm");
    expect(
      classifyBeacon("https://www.example.com/metrics/gtag/js?id=AW-123456789")
    ).toBe("google_ads");
    expect(
      classifyBeacon("https://www.example.com/metrics/ccm/collect?gtm=45He68j1&auid=1.2")
    ).toBe("google_ads");
    expect(looksTracked("https://www.example.com/metrics/g/collect?v=2&tid=G-ABC123")).toBe(true);
    expect(looksTracked("https://www.example.com/metrics/g/collect")).toBe(false);
  });
});
