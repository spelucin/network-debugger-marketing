import { describe, expect, it } from "vitest";
import type { MainWorldPageConsent } from "../messages";
import {
  detectConsentFromRequest,
  mergePageConsent,
  parseGcd,
  parseGcs,
  parseUsPrivacy,
} from "./consent-mode";

describe("parseGcs & parseGcd", () => {
  it("decodes GCS v1 binary and unset flags", () => {
    expect(parseGcs("G111")).toEqual({
      ad_storage: "granted",
      analytics_storage: "granted",
    });
    expect(parseGcs("G100")).toEqual({
      ad_storage: "denied",
      analytics_storage: "denied",
    });
    expect(parseGcs("G101")).toEqual({
      ad_storage: "denied",
      analytics_storage: "granted",
    });
    expect(parseGcs("G1-1")).toEqual({
      ad_storage: "not_set",
      analytics_storage: "granted",
    });
    expect(parseGcs("invalid")).toBeNull();
  });

  it("decodes GCD v2 4-signal letter matrix and ignores all-digit strings", () => {
    const preConsent = parseGcd("13p3p3p3p5");
    expect(preConsent).toEqual({
      ad_storage: { status: "denied", origin: "default", detail: "Denied by default" },
      analytics_storage: {
        status: "denied",
        origin: "default",
        detail: "Denied by default",
      },
      ad_user_data: { status: "denied", origin: "default", detail: "Denied by default" },
      ad_personalization: {
        status: "denied",
        origin: "default",
        detail: "Denied by default",
      },
    });

    const partialUpdate = parseGcd("13p3r3p3u5");
    expect(partialUpdate?.ad_storage?.status).toBe("denied");
    expect(partialUpdate?.analytics_storage).toEqual({
      status: "granted",
      origin: "updated",
      detail: "Granted on update (was denied)",
    });
    expect(partialUpdate?.ad_personalization).toEqual({
      status: "denied",
      origin: "updated",
      detail: "Denied on update (was granted)",
    });

    // Legacy UA all-digit gcd without letters
    expect(parseGcd("1313131313")).toBeNull();
  });
});

describe("detectConsentFromRequest", () => {
  it("decodes Google Consent Mode v2 with cookieless ping detection and DMA metadata", () => {
    const deniedGa4 = detectConsentFromRequest(
      "ga4",
      "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&gcs=G100&gcd=13p3p3p3p5&dma=1&dma_cps=sypham&npa=1",
      undefined,
      undefined,
      "page_view"
    );
    expect(deniedGa4).toBeDefined();
    expect(deniedGa4?.protocol).toBe("Google Consent Mode v2");
    expect(deniedGa4?.overall).toBe("denied");
    expect(deniedGa4?.cookielessPing).toBe(true);
    expect(deniedGa4?.raw).toEqual({
      gcs: "G100",
      gcd: "13p3p3p3p5",
      dma: true,
      dmaCps: "sypham",
      npa: true,
    });
    expect(deniedGa4?.signals.map((s) => `${s.key}:${s.status}:${s.origin}`)).toEqual([
      "ad_storage:denied:default",
      "analytics_storage:denied:default",
      "ad_user_data:denied:default",
      "ad_personalization:denied:default",
    ]);

    const partialGa4 = detectConsentFromRequest(
      "ga4",
      "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&gcs=G101&gcd=13p3r3p3p5",
      undefined,
      undefined,
      "page_view"
    );
    expect(partialGa4?.overall).toBe("partial");
    expect(partialGa4?.cookielessPing).toBe(true);

    const grantedGa4 = detectConsentFromRequest(
      "ga4",
      "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=purchase&gcs=G111&gcd=13r3r3r3r5",
      undefined,
      undefined,
      "purchase"
    );
    expect(grantedGa4?.overall).toBe("granted");
    expect(grantedGa4?.cookielessPing).toBeUndefined();
  });

  it("decodes Microsoft UET asc=G and asc=D consent parameters", () => {
    const deniedBing = detectConsentFromRequest(
      "bing",
      "https://bat.bing.com/action/0?ti=12345&evt=pageLoad&asc=D"
    );
    expect(deniedBing?.protocol).toBe("Microsoft UET Consent Mode");
    expect(deniedBing?.overall).toBe("denied");
    expect(deniedBing?.signals[0]).toMatchObject({
      key: "ad_storage",
      status: "denied",
    });

    const grantedBing = detectConsentFromRequest(
      "bing",
      "https://bat.bing.com/action/0?ti=12345&evt=purchase&asc=G"
    );
    expect(grantedBing?.overall).toBe("granted");
  });

  it("decodes Meta Limited Data Use and IAB US Privacy / TCF signals", () => {
    const metaLdu = detectConsentFromRequest(
      "meta",
      "https://www.facebook.com/tr/?id=123&ev=PageView&dpo=LDU&dpoco=1&dpost=1000"
    );
    expect(metaLdu?.protocol).toBe("Meta Limited Data Use");
    expect(metaLdu?.overall).toBe("denied");
    expect(metaLdu?.raw?.ldu).toBe(true);
    expect(metaLdu?.signals[0]?.detail).toContain("California");

    expect(parseUsPrivacy("1YYN")).toMatchObject({ valid: true, optedOut: true });
    expect(parseUsPrivacy("1YNN")).toMatchObject({ valid: true, optedOut: false });
    const ccpaOptOut = detectConsentFromRequest(
      "criteo",
      "https://gum.criteo.com/sync?a=1&us_privacy=1YYN"
    );
    expect(ccpaOptOut?.protocol).toBe("IAB US Privacy");
    expect(ccpaOptOut?.overall).toBe("denied");

    const tcfHit = detectConsentFromRequest(
      "linkedin",
      "https://px.ads.linkedin.com/collect?pid=1&gdpr=1&gdpr_consent=CPzHq4APzHq4AAHABBENArEgAAAAA"
    );
    expect(tcfHit?.protocol).toBe("IAB TCF v2");
    expect(tcfHit?.overall).toBe("configured");
    expect(tcfHit?.raw?.gdpr).toBe(true);
  });
});

describe("mergePageConsent vendor isolation", () => {
  const pageConsent: MainWorldPageConsent = {
    google: {
      ad_storage: { status: "denied", origin: "default" },
      analytics_storage: { status: "granted", origin: "updated" },
      functionality_storage: { status: "granted", origin: "default" },
    },
    clarity: {
      ad_storage: { status: "denied", origin: "updated" },
      analytics_storage: { status: "granted", origin: "updated" },
    },
  };

  it("attaches Clarity consentv2 state to Clarity beacons without leaking onto Meta or TikTok", () => {
    const clarityHit = mergePageConsent("clarity", "session", undefined, pageConsent);
    expect(clarityHit?.protocol).toBe("Clarity Consent v2");
    expect(clarityHit?.overall).toBe("partial");
    expect(clarityHit?.signals.map((s) => `${s.key}:${s.status}`)).toEqual([
      "ad_storage:denied",
      "analytics_storage:granted",
    ]);

    // Never leaks onto unrelated platforms
    expect(mergePageConsent("meta", "Purchase", undefined, pageConsent)).toBeUndefined();
    expect(mergePageConsent("tiktok", "ViewContent", undefined, pageConsent)).toBeUndefined();
    expect(mergePageConsent("matomo", "PageView", undefined, pageConsent)).toBeUndefined();
  });

  it("supplements Google network consent with extra gtag signals without overriding gcs/gcd", () => {
    const net = detectConsentFromRequest(
      "ga4",
      "https://www.google-analytics.com/g/collect?v=2&tid=G-1&en=page_view&gcs=G111&gcd=13r3r3r3r5",
      undefined,
      undefined,
      "page_view"
    );
    const merged = mergePageConsent("ga4", "page_view", net, pageConsent);
    // Network gcs=G111 (ad_storage: granted) wins over stale pageConsent ad_storage: denied
    expect(merged?.signals.find((s) => s.key === "ad_storage")?.status).toBe("granted");
    // Extra functionality_storage from gtag('consent', ...) is appended
    expect(merged?.signals.find((s) => s.key === "functionality_storage")?.status).toBe(
      "granted"
    );
  });
});
