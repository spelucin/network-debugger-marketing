import { describe, expect, it } from "vitest";
import {
  detectGtmFromCallStack,
  detectGtmFromRequestPayload,
  isGtmCompilerHash,
  matchGtmContainerScriptUrl,
  normalizeScriptLookupKey,
  parseStackUrls,
} from "./gtm-origin";

describe("matchGtmContainerScriptUrl", () => {
  it("recognizes standard, GTG, sGTM, and proxied GTM container loaders", () => {
    expect(
      matchGtmContainerScriptUrl("https://www.googletagmanager.com/gtm.js?id=GTM-N7Q3XK4")
    ).toEqual({ isGtm: true, containerId: "GTM-N7Q3XK4" });

    expect(
      matchGtmContainerScriptUrl("https://www.example.com/metrics/gtm.js?id=GTM-GTG123")
    ).toEqual({ isGtm: true, containerId: "GTM-GTG123" });

    expect(
      matchGtmContainerScriptUrl("https://sgtm.atlas.example/gtm.js?id=GTM-SRV999")
    ).toEqual({ isGtm: true, containerId: "GTM-SRV999" });

    expect(
      matchGtmContainerScriptUrl("https://sgtm.stape.io/custom.js?id=GTM-STP777")
    ).toEqual({ isGtm: true, containerId: "GTM-STP777" });
  });

  it("excludes standalone gtag.js GA4 and Google Ads loaders", () => {
    expect(
      matchGtmContainerScriptUrl("https://www.googletagmanager.com/gtag/js?id=G-ABC12345")
    ).toEqual({ isGtm: false });

    expect(
      matchGtmContainerScriptUrl("https://www.googletagmanager.com/gtag/js?id=AW-987654321")
    ).toEqual({ isGtm: false });
  });
});

describe("detectGtmFromCallStack", () => {
  it("extracts direct GTM container execution from V8 stack frames", () => {
    const stack = [
      "Error",
      "    at window.fetch (https://atlas.example/content-main.js:1:420)",
      "    at sendHit (https://connect.facebook.net/en_US/fbevents.js:24:1882)",
      "    at Object.eval [as fn] (https://www.googletagmanager.com/gtm.js?id=GTM-N7Q3XK4:412:91)",
      "    at https://atlas.example/app.js:10:5",
    ].join("\n");

    expect(parseStackUrls(stack)).toHaveLength(4);
    expect(detectGtmFromCallStack(stack)).toEqual({
      method: "stack",
      containerId: "GTM-N7Q3XK4",
    });
  });

  it("attributes async SDK beacons when the SDK was loaded by GTM and no external site caller sits below it", () => {
    const loaded = new Map<string, string>();
    const key = normalizeScriptLookupKey("https://connect.facebook.net/en_US/fbevents.js?v=2.9")!;
    loaded.set(key, "GTM-META01");

    const asyncQueueStack = [
      "Error",
      "    at HTMLImageElement.set [as src] (<anonymous>:1:100)",
      "    at flushQueue (https://connect.facebook.net/en_US/fbevents.js:24:901)",
      "    at https://connect.facebook.net/en_US/fbevents.js:24:120",
    ].join("\n");

    expect(detectGtmFromCallStack(asyncQueueStack, loaded)).toEqual({
      method: "sdk",
      containerId: "GTM-META01",
    });

    // When a website bundle calls fbq() directly, the deepest frame is app.bundle.js -> NOT GTM
    const directWebsiteCallStack = [
      "Error",
      "    at flushQueue (https://connect.facebook.net/en_US/fbevents.js:24:901)",
      "    at onClickBuy (https://atlas.example/static/app.bundle.js:88:14)",
    ].join("\n");

    expect(detectGtmFromCallStack(directWebsiteCallStack, loaded)).toBeUndefined();
  });
});

describe("detectGtmFromRequestPayload", () => {
  it("distinguishes GTM compiler hashes from standalone gtag.js hashes", () => {
    expect(isGtmCompilerHash("45He68j1h2v9191109959za200zd9191109959xea")).toBe(true);
    expect(isGtmCompilerHash("45je5410v9100000000z89191109959za200zb9191109959")).toBe(true);
    expect(isGtmCompilerHash("2wg4d0")).toBe(true);

    // Standalone gtag.js (no parent GTM container)
    expect(isGtmCompilerHash("45je5410v9100000000za200")).toBe(false);
    expect(isGtmCompilerHash("2oe4d0")).toBe(false);
  });

  it("detects GTM protocol parameters across Google, Meta, TikTok, Pinterest, and Snapchat", () => {
    expect(
      detectGtmFromRequestPayload(
        "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&gtm=45He68j1v9191109959za200"
      )
    ).toEqual({ method: "parameter" });

    expect(
      detectGtmFromRequestPayload(
        "https://www.googletagmanager.com/gtag/js?id=G-ABC123&cx=c&gtm=45He68j1"
      )
    ).toEqual({ method: "parameter" });

    expect(
      detectGtmFromRequestPayload(
        "https://www.facebook.com/tr/?id=123456&ev=Purchase&a=tmgoogletagmanager"
      )
    ).toEqual({ method: "parameter" });

    expect(
      detectGtmFromRequestPayload(
        "https://analytics.tiktok.com/api/v2/pixel",
        {},
        JSON.stringify({ event: "Purchase", partner_name: "GoogleTagManager" })
      )
    ).toEqual({ method: "parameter" });

    expect(
      detectGtmFromRequestPayload(
        "https://ct.pinterest.com/v3/?tid=26123&event=checkout&np=gtm"
      )
    ).toEqual({ method: "parameter" });

    expect(
      detectGtmFromRequestPayload(
        "https://tr.snapchat.com/p?pid=abc&ev=PURCHASE&pl=gtm"
      )
    ).toEqual({ method: "parameter" });
  });

  it("does not flag standalone gtag.js hits or GTM's own gtm.js container load", () => {
    expect(
      detectGtmFromRequestPayload(
        "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&gtm=2oe4d0"
      )
    ).toBeUndefined();

    expect(
      detectGtmFromRequestPayload(
        "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&gtm=45je5410v9100000000za200"
      )
    ).toBeUndefined();

    expect(
      detectGtmFromRequestPayload(
        "https://www.googletagmanager.com/gtm.js?id=GTM-N7Q3XK4"
      )
    ).toBeUndefined();
  });
});
