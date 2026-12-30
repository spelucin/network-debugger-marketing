import { describe, expect, it } from "vitest";
import type { MarketingRequest } from "../../core/types";
import { rawRequest } from "../../test/fixtures";
import {
  buildAiExport,
  buildCsvExport,
  buildHumanExport,
  buildJsonExport,
  formatCharCount,
  formatSpanMs,
} from "./export";

const FIXED_NOW = new Date("2026-12-29T17:30:00.000Z");

function makeRequest(
  url: string,
  overrides: Partial<MarketingRequest>
): MarketingRequest {
  const base = rawRequest(url, { tabId: 1 });
  return {
    ...base,
    platform: "ga4",
    unknown: false,
    ...overrides,
  };
}

describe("export serializers", () => {
  const purchaseGa4 = makeRequest(
    "https://sgtm.shop.example/g/collect?v=2&tid=G-SHOP123&en=purchase",
    {
      timestamp: 1_700_000_002_000,
      platform: "ga4",
      method: "POST",
      eventName: "purchase",
      serverSide: {
        kind: "sgtm",
        badge: "sGTM",
        label: "Server-Side GTM",
        host: "sgtm.shop.example",
        endpoint: "/g/collect",
        provider: "Stape",
      },
      decoded: {
        platform: "ga4",
        eventName: "purchase",
        meta: { measurementId: "G-SHOP123" },
        standardParameters: [
          {
            key: "dl",
            label: "Page Location",
            value: "https://shop.example/thank-you",
            category: "standard",
          },
          {
            key: "epn.value",
            label: "Value",
            value: 119,
            category: "standard",
          },
          {
            key: "ep.currency",
            label: "Currency",
            value: "USD",
            category: "standard",
          },
          {
            key: "ep.transaction_id",
            label: "Transaction ID",
            value: "ORD-9001",
            category: "standard",
          },
        ],
        customParameters: [
          {
            key: "ep.customer_tier",
            label: "customer_tier",
            value: "vip",
            category: "custom",
          },
        ],
        contextParameters: [
          {
            key: "ul",
            label: "User Language",
            value: "en-us",
            category: "context",
          },
        ],
        ecommerce: {
          isPurchase: true,
          value: 119,
          currency: "USD",
          transaction_id: "ORD-9001",
          shipping: 0,
          coupon: "WINTER10",
          items: [
            {
              item_id: "SKU-42",
              item_name: "Trail Runner",
              item_variant: "Blue",
              brand: "Acme",
              price: 59.5,
              quantity: 2,
            },
          ],
        },
      },
    }
  );

  const metaPurchase = makeRequest(
    "https://www.facebook.com/tr/?id=998877&ev=Purchase",
    {
      timestamp: 1_700_000_001_000,
      platform: "meta",
      method: "GET",
      eventName: "Purchase",
      decoded: {
        platform: "meta",
        eventName: "Purchase",
        meta: { pixelId: "998877", eventId: "DEDUP-9001" },
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        ecommerce: {
          isPurchase: true,
          value: 119,
          currency: "USD",
          items: [],
        },
      },
    }
  );

  const unknownHit = makeRequest(
    "https://collector.custom.example/ingest?foo=bar",
    {
      timestamp: 1_700_000_003_500,
      platform: "unknown",
      method: "POST",
      unknown: true,
      queryParams: { foo: "bar" },
      bodyText: '{"hello":"world"}',
    }
  );

  it("builds human-readable Markdown for tab, filtered, and single-request scopes", () => {
    const tabMd = buildHumanExport([purchaseGa4, metaPurchase, unknownHit], {
      scope: "filtered",
      totalTabCount: 10,
      exportedAt: FIXED_NOW,
      detectedPlatforms: [
        { platform: "gtm", hits: 0, scriptIds: ["GTM-CONT1"] },
      ],
    });

    expect(tabMd).toContain(
      "# Network Decoder — Filtered Capture (3 of 10)"
    );
    expect(tabMd).toContain(
      "**Loaded SDKs (0 beacons in view):** Google Tag Manager (GTM-CONT1)"
    );
    expect(tabMd).toContain("## Timeline");

    // Chronological order: Meta (t=1000) comes before GA4 (t=2000)
    const metaIdx = tabMd.indexOf("### 1. Meta — Purchase");
    const ga4Idx = tabMd.indexOf("### 2. Google Analytics 4 — purchase");
    expect(metaIdx).toBeGreaterThan(-1);
    expect(ga4Idx).toBeGreaterThan(metaIdx);

    // Ecommerce + routing + CAPI dedup appear cleanly without redundant Value param
    expect(tabMd).toContain("**Server-Side:** Server-Side GTM · Stape");
    expect(tabMd).toContain("**CAPI Dedup Event ID:** `DEDUP-9001`");
    expect(tabMd).toContain("**Transaction:** `ORD-9001`");
    expect(tabMd).toContain("Trail Runner");
    expect(tabMd).toContain("- **Page Location** (`dl`): `https://shop.example/thank-you`");
    expect(tabMd).toContain("- `customer_tier`: `vip`");
    expect(tabMd).not.toContain("- **Value**");

    // Unknown fallback includes query params and body block
    expect(tabMd).toContain("### 3. Unknown — Unknown request");
    expect(tabMd).toContain('- `foo`: `"bar"`'.replace(/"/g, ""));
    expect(tabMd).toContain('{"hello":"world"}');

    // Single-request scope omits session summary and timeline table
    const singleMd = buildHumanExport([purchaseGa4], { scope: "single" });
    expect(singleMd.startsWith("# Google Analytics 4 — purchase")).toBe(true);
    expect(singleMd).not.toContain("## Timeline");
  });

  it("builds compact self-describing AI JSON with dedup, idle SDKs, burst folding, and truncation", () => {
    const longToken = "x".repeat(400);
    const pings = Array.from({ length: 4 }, (_, i) =>
      makeRequest("https://www.clarity.ms/collect", {
        timestamp: 1_700_000_010_000 + i * 500,
        platform: "clarity",
        method: "POST",
        eventName: "ping",
        decoded: {
          platform: "clarity",
          eventName: "ping",
          meta: { projectId: "CLR-1" },
          standardParameters: [
            {
              key: "seq",
              label: "Sequence",
              value: i + 1,
              category: "standard",
            },
            {
              key: "ts",
              label: "Timestamp",
              value: 100 + i,
              category: "standard",
            },
            ...(i === 0
              ? [
                  {
                    key: "blob",
                    label: "Blob",
                    value: longToken,
                    category: "standard" as const,
                  },
                ]
              : []),
          ],
          customParameters: [],
          contextParameters: [],
        },
      })
    );

    const { text, truncatedCount } = buildAiExport(
      [purchaseGa4, metaPurchase, ...pings],
      {
        scope: "tab",
        version: "1.6.1",
        exportedAt: FIXED_NOW,
        detectedPlatforms: [
          { platform: "gtm", hits: 0, scriptIds: ["GTM-XYZ"] },
          { platform: "ga4", hits: 1, scriptIds: ["G-SHOP123"] },
        ],
      }
    );

    expect(truncatedCount).toBe(1);
    const parsed = JSON.parse(text);
    expect(parsed._schema).toBe("network-decoder-ai-v1");
    expect(parsed._meta.count).toBe(6);
    // 2 purchases + 4 folded clarity pings => 3 emitted rows
    expect(parsed._meta.rows).toBe(3);
    expect(parsed.platforms.gtm).toEqual({
      name: "Google Tag Manager",
      hits: 0,
      scriptIds: ["GTM-XYZ"],
    });
    expect(parsed.platforms.ga4.scriptIds).toEqual(["G-SHOP123"]);

    const [first, second, third] = parsed.events;
    // First chronological event is Meta Purchase with CAPI dedup id; GET omits `m`
    expect(first.t).toBe("meta");
    expect(first.pur).toBe(true);
    expect(first.dedup).toBe("DEDUP-9001");
    expect(first.m).toBeUndefined();

    // Second is GA4 purchase via sGTM; redundant ecommerce scalar params omitted from `p`
    expect(second.t).toBe("ga4");
    expect(second.m).toBe("POST");
    expect(second.ss.badge).toBe("sGTM");
    expect(second.ecom.transaction_id).toBe("ORD-9001");
    expect(second.p).toEqual({ dl: "https://shop.example/thank-you" });
    expect(second.cp).toEqual({ customer_tier: "vip" });

    // Third row folds the 4 Clarity pings and wraps the 400-char string
    expect(third.t).toBe("clarity");
    expect(third.rep.n).toBe(4);
    expect(third.rep.vary).toContain("p.seq");
    expect(third.rep.varyLow).toContain("p.ts");
    expect(third.p.blob._trunc).toBe(160);
    expect(third.p.blob.prefix.length).toBe(240);
  });

  it("sorts JSON export chronologically and includes routing and purchase fields", () => {
    const json = JSON.parse(buildJsonExport([purchaseGa4, metaPurchase, unknownHit]));
    expect(json).toHaveLength(3);
    expect(json[0].platform).toBe("meta");
    expect(json[0].dedup_event_id).toBe("DEDUP-9001");
    expect(json[1].platform).toBe("ga4");
    expect(json[1].is_purchase).toBe(true);
    expect(json[1].server_side.provider).toBe("Stape");
    expect(json[2].platform).toBe("unknown");
    expect(json[2].raw_body).toBe('{"hello":"world"}');
  });

  it("builds CSV export with routing columns and neutralizes formula injection", () => {
    const malicious = makeRequest("https://analytics.google.com/g/collect", {
      timestamp: 1_700_000_005_000,
      platform: "ga4",
      eventName: "=CMD|' /C calc'!A0",
      decoded: {
        platform: "ga4",
        eventName: "=CMD|' /C calc'!A0",
        meta: { measurementId: "@SUM(1,2)" },
        standardParameters: [
          {
            key: "epn.value",
            label: "Value",
            value: -15.5,
            category: "standard",
          },
        ],
        customParameters: [],
        contextParameters: [],
      },
    });

    const csv = buildCsvExport([purchaseGa4, malicious]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe(
      "timestamp,time,platform,event,method,id,via_gtm,consent,is_purchase,transaction_id,value,currency,items_count,dedup_event_id,routing,url"
    );
    // Purchase row includes routing and item count
    expect(lines[1]).toContain(",POST,G-SHOP123,,,true,ORD-9001,119,USD,1,,sGTM (Stape),");
    // Formula-prefixed cells get leading single-quote, while -15.5 stays numeric
    expect(lines[2]).toContain("'=CMD|' /C calc'!A0");
    expect(lines[2]).toContain("'@SUM(1,2)");
    expect(lines[2]).toContain(",-15.5,");
  });

  it("includes GTM origin and Consent Mode signals across CSV, JSON, Human, and AI exports", () => {
    const gtmConsentHit = makeRequest(
      "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view",
      {
        timestamp: 1_700_000_000_500,
        platform: "ga4",
        eventName: "page_view",
        gtm: { method: "stack", containerId: "GTM-EXP123" },
        consent: {
          protocol: "Google Consent Mode v2",
          overall: "denied",
          cookielessPing: true,
          signals: [
            {
              key: "ad_storage",
              label: "Ad Storage",
              status: "denied",
              origin: "default",
            },
          ],
        },
        decoded: {
          platform: "ga4",
          eventName: "page_view",
          meta: { measurementId: "G-ABC123" },
          standardParameters: [],
          customParameters: [],
          contextParameters: [],
        },
      }
    );

    const csv = buildCsvExport([gtmConsentHit]);
    expect(csv).toContain(",GTM-EXP123,denied,false,");

    const json = JSON.parse(buildJsonExport([gtmConsentHit]));
    expect(json[0].via_gtm).toBe(true);
    expect(json[0].gtm.containerId).toBe("GTM-EXP123");
    expect(json[0].consent.overall).toBe("denied");

    const human = buildHumanExport([gtmConsentHit], { exportedAt: FIXED_NOW });
    expect(human).toContain("GTM (GTM-EXP123)");
    expect(human).toContain("**Consent Mode:** Google Consent Mode v2 (`denied`, cookieless ping)");

    const ai = JSON.parse(buildAiExport([gtmConsentHit], { exportedAt: FIXED_NOW }).text);
    expect(ai.events[0].gtm).toEqual({ via: "stack", id: "GTM-EXP123" });
    expect(ai.events[0].cm).toEqual({
      proto: "Google Consent Mode v2",
      state: "denied",
      cookieless: true,
      sigs: { ad_storage: "denied" },
    });
  });

  it("formats durations and character counts cleanly", () => {
    expect(formatSpanMs(0)).toBe("0ms");
    expect(formatSpanMs(450)).toBe("450ms");
    expect(formatSpanMs(2400)).toBe("2.4s");
    expect(formatSpanMs(65_000)).toBe("1m 5s");
    expect(formatCharCount(850)).toBe("850 chars");
    expect(formatCharCount(2450)).toBe("2.5K chars");
  });
});
