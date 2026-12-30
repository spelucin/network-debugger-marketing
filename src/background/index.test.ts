import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: any[]) => any;

const listeners: Record<string, Listener> = {};
const pendingStorageGets: Array<(value: Record<string, unknown>) => void> = [];
const installedListeners: Listener[] = [];
const setBadgeText = vi.fn(async () => undefined);
const setBadgeBackgroundColor = vi.fn(async () => undefined);

(globalThis as any).chrome = {
  storage: {
    session: {
      get: () =>
        new Promise<Record<string, unknown>>((resolve) => {
          pendingStorageGets.push(resolve);
        }),
      set: async () => undefined,
      remove: async () => undefined,
    },
    onChanged: { addListener: () => undefined, removeListener: () => undefined },
  },
  runtime: {
    getManifest: () => ({ version: "1.6.1", permissions: ["webRequest"] }),
    onMessage: { addListener: (fn: Listener) => (listeners.message = fn) },
    onInstalled: { addListener: (fn: Listener) => installedListeners.push(fn) },
    onStartup: { addListener: () => undefined },
  },
  webRequest: {
    onBeforeRequest: {
      addListener: (fn: Listener) => (listeners.beforeRequest = fn),
    },
    onCompleted: {
      addListener: (fn: Listener) => (listeners.completedRequest = fn),
    },
  },
  tabs: {
    onActivated: { addListener: (fn: Listener) => (listeners.tabActivated = fn) },
    onUpdated: { addListener: (fn: Listener) => (listeners.tabUpdated = fn) },
    onRemoved: { addListener: (fn: Listener) => (listeners.tabRemoved = fn) },
    query: async () => [{ id: 7, active: true }],
  },
  windows: {
    getLastFocused: async () => ({ id: 1 }),
    onFocusChanged: { addListener: () => undefined },
    WINDOW_ID_NONE: -1,
  },
  action: {
    setBadgeText,
    setBadgeBackgroundColor,
  },
  sidePanel: { setPanelBehavior: async () => undefined },
};

function flushStorage() {
  while (pendingStorageGets.length > 0) {
    const resolve = pendingStorageGets.shift();
    resolve?.({});
  }
}

interface SnapshotResponse {
  ok: boolean;
  snapshot?: { requests: Array<Record<string, unknown>> };
}

async function getSnapshot(): Promise<SnapshotResponse> {
  return new Promise<SnapshotResponse>((resolve) => {
    listeners["message"]!({ type: "get-snapshot" }, {}, resolve);
  });
}

describe("background cold-start buffering", () => {
  it("keeps the tracking burst that arrives alongside a navigation while hydrating", async () => {
    await import("./index");

    // Both events land before hydration completes, as on a cold worker wake:
    // the navigation "loading" event first, then the page's tracking burst.
    listeners["tabUpdated"]!(7, { status: "loading" });
    listeners["beforeRequest"]!({
      requestId: "1",
      tabId: 7,
      method: "GET",
      type: "xmlhttprequest",
      url: "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&cid=1.2&sid=1",
    });

    flushStorage();

    const snapshot = await getSnapshot();
    expect(snapshot.ok).toBe(true);
    expect(snapshot.snapshot?.requests).toHaveLength(1);
    expect(snapshot.snapshot?.requests[0]?.eventName).toBe("page_view");
  });
});

describe("background self-test", () => {
  const SELF_TEST_URL =
    "https://www.googletagmanager.com/gtc.js?id=ND-SELFTEST";

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true })));
    setBadgeText.mockClear();
    setBadgeBackgroundColor.mockClear();
    installedListeners.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("raises a badge warning when webRequest delivery is broken", async () => {
    vi.useFakeTimers();
    await import("./index");
    for (const fire of installedListeners) fire();

    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetch).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(setBadgeText).toHaveBeenCalledWith({ text: "!" });
    expect(setBadgeBackgroundColor).toHaveBeenCalledWith({ color: "#dc2626" });
  });

  it("stays quiet when the probe request is observed", async () => {
    vi.useFakeTimers();
    await import("./index");
    for (const fire of installedListeners) fire();
    listeners["beforeRequest"]!({ url: SELF_TEST_URL });

    await vi.advanceTimersByTimeAsync(7_000);
    expect(setBadgeText).not.toHaveBeenCalledWith({ text: "!" });
  });

  it("never stores the self-test beacon as a captured request", async () => {
    vi.useFakeTimers();
    await import("./index");
    listeners["beforeRequest"]!({ url: SELF_TEST_URL });
    flushStorage();

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(0);
  });
});

describe("toolbar badge", () => {
  beforeEach(() => {
    vi.resetModules();
    setBadgeText.mockClear();
    setBadgeBackgroundColor.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function sendResources(
    resources: Array<{ url: string; type?: string }>
  ): Promise<unknown> {
    return new Promise((resolve) => {
      listeners["message"]!(
        { type: "mainworld-resources", resources },
        { tab: { id: 7 } },
        resolve
      );
    });
  }

  it("converges to the true total instead of freezing on a burst's first count", async () => {
    vi.useFakeTimers();
    await import("./index");
    flushStorage();

    // A page-load burst: three captures land within one 400ms window.
    await sendResources([
      { url: "https://connect.facebook.net/en_US/fbevents.js", type: "script" },
      {
        url: "https://connect.facebook.net/signals/config/123456789?v=2.9.145",
        type: "script",
      },
      { url: "https://www.clarity.ms/tag/proj42", type: "script" },
    ]);

    await vi.advanceTimersByTimeAsync(400);
    // Every scheduleBadge call coalesced; the final, largest count won.
    expect(setBadgeText).toHaveBeenCalledWith({ text: "3" });
    expect(setBadgeBackgroundColor).toHaveBeenCalledWith({ color: "#2e6bc6" });
  });

  it("clears the badge when the list is emptied", async () => {
    vi.useFakeTimers();
    await import("./index");
    flushStorage();

    await sendResources([
      { url: "https://connect.facebook.net/en_US/fbevents.js", type: "script" },
    ]);
    await vi.advanceTimersByTimeAsync(400);
    expect(setBadgeText).toHaveBeenCalledWith({ text: "1" });

    listeners["message"]!({ type: "clear-capture" }, {}, () => undefined);
    await vi.advanceTimersByTimeAsync(400);
    expect(setBadgeText).toHaveBeenCalledWith({ text: "" });
  });
});

describe("main-world ingestion", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  function sendMainWorld(
    payload: Record<string, unknown>,
    sender: unknown = { tab: { id: 7 } }
  ): Promise<unknown> {
    return new Promise((resolve) => {
      listeners["message"]!(
        { type: "mainworld-request", payload },
        sender,
        resolve
      );
    });
  }

  const GA_URL =
    "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&cid=1.2&sid=1";

  it("captures page-hooked tracking calls and decodes them", async () => {
    await import("./index");
    flushStorage();

    await sendMainWorld({ kind: "fetch", method: "GET", url: GA_URL });

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
    expect(snapshot.snapshot?.requests[0]?.eventName).toBe("page_view");
  });

  it("parses request bodies reported by the page hooks", async () => {
    await import("./index");
    flushStorage();

    await sendMainWorld({
      kind: "beacon",
      method: "POST",
      url: GA_URL,
      bodyText: "v=2&tid=G-ABC123&en=page_view&cid=1.2&sid=1",
    });

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
    expect(snapshot.snapshot?.requests[0]?.method).toBe("POST");
  });

  it("keeps large capture sessions below the session-storage safety budget", async () => {
    await import("./index");
    flushStorage();

    const bodyText =
      "v=2&tid=G-ABC123&en=page_view&cid=1.2&sid=1&custom=" + "x".repeat(500_000);
    for (let i = 0; i < 8; i += 1) {
      await sendMainWorld({
        kind: "beacon",
        method: "POST",
        url: `${GA_URL}&request=${i}`,
        bodyText,
      });
    }

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests.length).toBeGreaterThan(0);
    expect(snapshot.snapshot?.requests.length).toBeLessThan(8);
  });

  it("drops the webRequest duplicate of a page-hooked call", async () => {
    await import("./index");
    flushStorage();

    await sendMainWorld({ kind: "fetch", method: "GET", url: GA_URL });
    listeners["beforeRequest"]!({
      requestId: "9",
      tabId: 7,
      method: "GET",
      type: "xmlhttprequest",
      url: GA_URL,
    });

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
  });

  it("drops the page-hooked duplicate of a webRequest call", async () => {
    await import("./index");
    flushStorage();

    listeners["beforeRequest"]!({
      requestId: "10",
      tabId: 7,
      method: "GET",
      type: "xmlhttprequest",
      url: GA_URL,
    });
    await sendMainWorld({ kind: "fetch", method: "GET", url: GA_URL });

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
  });
});

describe("observation plane (capture stats)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  function sendCompleted(details: Record<string, unknown>): void {
    listeners["completedRequest"]!(details);
  }

  async function getStats(): Promise<{
    ok: boolean;
    stats?: {
      platforms: Array<{ platform: string; hits: number; scriptIds: string[] }>;
      perf: { observed: number; matched: number; avgMs: number };
    };
  }> {
    return new Promise((resolve) => {
      listeners["message"]!(
        { type: "get-capture-stats", tabId: 7 },
        {},
        resolve
      );
    });
  }

  it("builds per-tab platform presence and throughput from completed requests", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    sendCompleted({
      url: "https://www.google-analytics.com/g/collect?v=2",
      tabId: 7,
      type: "xmlhttprequest",
    });
    // SDK loader only — Meta shows up before any /tr beacon fires
    sendCompleted({
      url: "https://connect.facebook.net/en_US/fbevents.js",
      tabId: 7,
      type: "script",
    });
    // Unmatched traffic still counts toward observed
    sendCompleted({
      url: "https://cdn.example.com/app.bundle.js",
      tabId: 7,
      type: "script",
    });
    // Another tab must not leak into tab 7's snapshot
    sendCompleted({
      url: "https://www.clarity.ms/tag/proj42",
      tabId: 99,
      type: "script",
    });
    // Ad creatives are not tagging signals — image from an ad host is skipped
    sendCompleted({
      url: "https://securepubads.g.doubleclick.net/pcs/view?ad_url=x.png",
      tabId: 7,
      type: "image",
    });

    const res = await getStats();
    expect(res.ok).toBe(true);
    expect(res.stats?.perf.observed).toBe(3);
    // GA + the Meta SDK loader (which classifies via the connect.facebook.net
    // host rule); cdn.example.com stays unmatched.
    expect(res.stats?.perf.matched).toBe(2);
    const ga = res.stats?.platforms.find((p) => p.platform === "ga4");
    expect(ga?.hits).toBe(1);
    const meta = res.stats?.platforms.find((p) => p.platform === "meta");
    expect(meta).toBeDefined();
    expect(res.stats?.perf.avgMs).toBeTypeOf("number");
  });

  it("records script ids lifted from loader urls", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot(); // ensure init (and listener wiring) has settled

    sendCompleted({
      url: "https://www.googletagmanager.com/gtag/js?id=AW-1100011",
      tabId: 7,
      type: "script",
    });

    const res = await getStats();
    const ads = res.stats?.platforms.find((p) => p.platform === "google_ads");
    expect(ads?.scriptIds).toContain("AW-1100011");
  });

  it("accepts page-side resource feeds where webRequest is blind", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot(); // ensure init (and listener wiring) has settled

    const sendResources = (
      urls: Array<{ url: string; type?: string }>,
      sender: Record<string, unknown>
    ): void => {
      listeners["message"]!(
        { type: "mainworld-resources", resources: urls },
        sender,
        () => undefined
      );
    };

    sendResources(
      [
        { url: "https://www.google-analytics.com/g/collect?v=2&tid=G-FEED1" },
        // SDK loader now classifies as meta via the host rule.
        { url: "https://connect.facebook.net/en_US/fbevents.js", type: "script" },
        { url: "https://www.clarity.ms/tag/feedproj", type: "script" },
        { url: "https://cdn.example.com/app.bundle.js" }, // unrelated — filtered upstream
      ].slice(0, 3),
      { tab: { id: 7 } }
    );

    const res = await getStats();
    expect(res.stats?.perf.observed).toBe(3);
    expect(res.stats?.perf.matched).toBe(3); // GA + Meta + Clarity all match
    const ga = res.stats?.platforms.find((p) => p.platform === "ga4");
    expect(ga?.hits).toBe(1);
    const meta = res.stats?.platforms.find((p) => p.platform === "meta");
    expect(meta).toBeDefined();

    // Duplicate sightings (SPA re-runs, relay retries) must not double-count.
    sendResources(
      [{ url: "https://www.google-analytics.com/g/collect?v=2&tid=G-FEED1" }],
      { tab: { id: 7 } }
    );
    const again = await getStats();
    expect(again.stats?.perf.observed).toBe(3);

    // Batches without a tab context are ignored entirely.
    sendResources([{ url: "https://www.google-analytics.com/g/collect?v=3" }], {});
    const noTab = await getStats();
    expect(noTab.stats?.perf.observed).toBe(3);
  });
});

describe("resource capture (page-load traffic)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  function sendResources(
    resources: Array<{ url: string; type?: string }>,
    sender: Record<string, unknown> = { tab: { id: 7 } }
  ): Promise<unknown> {
    return new Promise((resolve) => {
      listeners["message"]!(
        { type: "mainworld-resources", resources },
        sender,
        resolve
      );
    });
  }

  const SDK_LOAD = { url: "https://connect.facebook.net/en_US/fbevents.js", type: "script" };
  const CONFIG = {
    url: "https://connect.facebook.net/signals/config/123456789?v=2.9.145",
    type: "script",
  };

  it("captures the SDK loader and pixel config as decoded requests", async () => {
    await import("./index");
    flushStorage();

    await sendResources([SDK_LOAD, CONFIG]);

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(2);
    const events = (snapshot.snapshot?.requests ?? []).map((r) => r.eventName);
    expect(events).toEqual(expect.arrayContaining(["SDK Load", "config"]));
  });

  it("skips css/navigation feeds and static-asset images", async () => {
    await import("./index");
    flushStorage();

    await sendResources([
      { url: "https://connect.facebook.net/en_US/fbevents.js", type: "script" },
      // css/navigation loads are never tagging calls.
      { url: "https://connect.facebook.net/styles.css", type: "css" },
      { url: "https://connect.facebook.net/scripts", type: "navigation" },
      // Ad-host creatives carry file extensions and are not pixels.
      {
        url: "https://scontent.example.com/ad-creative.png?campaign=x",
        type: "img",
      },
    ]);

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
    expect(snapshot.snapshot?.requests[0]?.eventName).toBe("SDK Load");
  });

  it("captures noscript-style pixel images", async () => {
    await import("./index");
    flushStorage();

    await sendResources([
      { url: "https://www.facebook.com/tr/?id=123456789&ev=PageView", type: "img" },
    ]);

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
    expect(snapshot.snapshot?.requests[0]?.eventName).toBe("PageView");
  });

  it("dedups a re-delivered resource burst", async () => {
    await import("./index");
    flushStorage();

    await sendResources([SDK_LOAD]);
    await sendResources([SDK_LOAD]);

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(1);
  });

  it("keeps a page load that arrives while the worker is still hydrating", async () => {
    await import("./index");

    // Nothing has resolved storage yet — the resource burst lands pre-init.
    await sendResources([CONFIG]);
    await sendResources([SDK_LOAD]);

    flushStorage();

    const snapshot = await getSnapshot();
    expect(snapshot.snapshot?.requests).toHaveLength(2);
  });

  it("captures first-party Google Tag Gateway traffic and exposes gateway stats", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    await sendResources([
      {
        url: "https://www.example.com/metrics/gtm.js?id=GTM-GTG123",
        type: "script",
      },
    ]);

    listeners["message"]!(
      {
        type: "mainworld-request",
        payload: {
          kind: "fetch",
          method: "POST",
          url: "https://www.example.com/metrics/g/collect?v=2&tid=G-GTG456&en=page_view",
        },
      },
      { tab: { id: 7 } },
      () => undefined
    );

    const snapshot = await getSnapshot();
    const gtmReq = snapshot.snapshot?.requests.find((r) => r.platform === "gtm");
    expect(gtmReq?.eventName).toBe("Container Load");
    expect(gtmReq?.unknown).toBe(false);
    expect(gtmReq?.gateway).toEqual({
      kind: "google_tag_gateway",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });

    const gaReq = snapshot.snapshot?.requests.find((r) => r.platform === "ga4");
    expect(gaReq).toBeDefined();
    expect(gaReq?.eventName).toBe("page_view");
    expect(gaReq?.gateway).toEqual({
      kind: "google_tag_gateway",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });

    const stats = await new Promise<{
      ok: boolean;
      stats?: {
        platforms: Array<{ platform: string; hits: number; scriptIds: string[] }>;
        gateway?: { kind: string; host: string; pathPrefix: string };
      };
    }>((resolve) => {
      listeners["message"]!(
        { type: "get-capture-stats", tabId: 7 },
        {},
        resolve
      );
    });
    expect(stats.stats?.gateway).toEqual({
      kind: "google_tag_gateway",
      host: "www.example.com",
      pathPrefix: "/metrics",
    });
    const gtm = stats.stats?.platforms.find((p) => p.platform === "gtm");
    expect(gtm?.scriptIds).toContain("GTM-GTG123");
  });

  it("decodes Amplitude CDN SDK loads instead of marking them unknown", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    listeners["beforeRequest"]!({
      requestId: "amp-sdk-1",
      tabId: 7,
      method: "GET",
      type: "script",
      url: "https://cdn.amplitude.com/libs/amplitude-4.5.2-min.gz.js",
    });

    const snapshot = await getSnapshot();
    const amp = snapshot.snapshot?.requests.find((r) => r.platform === "amplitude");
    expect(amp).toBeDefined();
    expect(amp?.unknown).toBe(false);
    expect(amp?.eventName).toBe("SDK Load");
  });
});

describe("DevTools Network per-tab isolation & Preserve log", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("keeps independent logs per tab across tab switches and respects Preserve log on reload", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    // Capture a request on Tab 7 and another on Tab 8
    listeners["beforeRequest"]!({
      requestId: "t7-1",
      tabId: 7,
      method: "GET",
      type: "xmlhttprequest",
      url: "https://www.google-analytics.com/g/collect?v=2&tid=G-TAB007&en=page_view",
    });
    listeners["beforeRequest"]!({
      requestId: "t8-1",
      tabId: 8,
      method: "GET",
      type: "script",
      url: "https://cdn.amplitude.com/libs/amplitude-4.5.2-min.gz.js",
    });

    // Switching from Tab 7 -> Tab 8 -> Tab 7 never clears either tab's log
    listeners["tabActivated"]!({ tabId: 8, windowId: 1 });
    listeners["tabActivated"]!({ tabId: 7, windowId: 1 });

    let snap = await getSnapshot();
    expect(snap.snapshot?.requests).toHaveLength(2);

    // Reloading Tab 7 with Preserve log OFF clears ONLY Tab 7, leaving Tab 8 intact
    listeners["tabUpdated"]!(7, { status: "loading" });
    snap = await getSnapshot();
    expect(snap.snapshot?.requests).toHaveLength(1);
    expect(snap.snapshot?.requests[0]?.tabId).toBe(8);

    // Turn Preserve log ON: reloading Tab 8 keeps Tab 8's existing log
    await new Promise((resolve) => {
      listeners["message"]!(
        { type: "set-preserve-log", preserveLog: true },
        {},
        resolve
      );
    });
    listeners["tabUpdated"]!(8, { status: "loading" });
    listeners["beforeRequest"]!({
      requestId: "t8-2",
      tabId: 8,
      method: "GET",
      type: "xmlhttprequest",
      url: "https://www.google-analytics.com/g/collect?v=2&tid=G-TAB008&en=scroll",
    });

    snap = await getSnapshot();
    expect(snap.snapshot?.requests.filter((r) => r.tabId === 8)).toHaveLength(2);

    // Closing Tab 8 removes only Tab 8's log
    listeners["tabRemoved"]!(8);
    snap = await getSnapshot();
    expect(snap.snapshot?.requests.filter((r) => r.tabId === 8)).toHaveLength(0);
  });
});

describe("GTM origin & Consent Mode enrichment", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("marks GTM-triggered requests, backfills single-tab container ID, and avoids self-marking gtm.js", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    // 1. GTM container load arrives first on tab 7 — records GTM-TAB777 without self-badging
    listeners["beforeRequest"]!({
      requestId: "gtm-1",
      tabId: 7,
      method: "GET",
      type: "script",
      url: "https://www.googletagmanager.com/gtm.js?id=GTM-TAB777",
    });

    // 2. GA4 hit with GTM compiler hash (`gtm=45He...`) and Google Consent Mode v2 (`gcs=G100&gcd=13p3p3p3p5`)
    listeners["beforeRequest"]!({
      requestId: "ga-1",
      tabId: 7,
      method: "GET",
      type: "xmlhttprequest",
      url: "https://www.google-analytics.com/g/collect?v=2&tid=G-ABC123&en=page_view&gtm=45He68j1v9191109959za200&gcs=G100&gcd=13p3p3p3p5&dma=1",
    });

    // 3. Standalone gtag.js hit (`gtm=45je...` without parent GTM link) on another tab
    listeners["beforeRequest"]!({
      requestId: "ga-2",
      tabId: 9,
      method: "GET",
      type: "xmlhttprequest",
      url: "https://www.google-analytics.com/g/collect?v=2&tid=G-SOLO99&en=page_view&gtm=45je5410v9100000000za200",
    });

    const snap = await getSnapshot();
    const list = snap.snapshot?.requests ?? [];

    const gtmContainer = list.find((r) => r.platform === "gtm");
    expect(gtmContainer?.eventName).toBe("Container Load");
    expect(gtmContainer?.gtm).toBeUndefined();

    const gaGtm = list.find((r) => r.tabId === 7 && r.platform === "ga4");
    expect(gaGtm?.gtm).toEqual({
      method: "parameter",
      containerId: "GTM-TAB777",
    });
    expect(gaGtm?.consent).toMatchObject({
      protocol: "Google Consent Mode v2",
      overall: "denied",
      cookielessPing: true,
    });

    const gaSolo = list.find((r) => r.tabId === 9 && r.platform === "ga4");
    expect(gaSolo?.gtm).toBeUndefined();
  });

  it("enriches an already-captured webRequest when mainworld GTM initiator arrives milliseconds later", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    const META_URL =
      "https://www.facebook.com/tr/?id=999111&ev=Purchase&cd%5Bvalue%5D=89&cd%5Bcurrency%5D=USD";

    // webRequest wins the race first (no call-stack info)
    listeners["beforeRequest"]!({
      requestId: "meta-1",
      tabId: 7,
      method: "GET",
      type: "image",
      url: META_URL,
    });

    // Main-world DOM img.src initiator arrives 3ms later with GTM stack attribution
    await new Promise((resolve) => {
      listeners["message"]!(
        {
          type: "mainworld-initiator",
          url: META_URL,
          gtm: { method: "stack", containerId: "GTM-RACE01" },
        },
        { tab: { id: 7 } },
        resolve
      );
    });

    const snap = await getSnapshot();
    const metaReqs = (snap.snapshot?.requests ?? []).filter(
      (r) => r.platform === "meta"
    );
    expect(metaReqs).toHaveLength(1);
    expect(metaReqs[0]?.gtm).toEqual({
      method: "stack",
      containerId: "GTM-RACE01",
    });
  });

  it("pairs in-page Clarity consentv2 commands with Clarity beacons without leaking onto Meta", async () => {
    await import("./index");
    flushStorage();
    await getSnapshot();

    await new Promise((resolve) => {
      listeners["message"]!(
        {
          type: "mainworld-consent",
          pageConsent: {
            clarity: {
              ad_storage: { status: "denied", origin: "updated" },
              analytics_storage: { status: "granted", origin: "updated" },
            },
          },
        },
        { tab: { id: 7 } },
        resolve
      );
    });

    listeners["beforeRequest"]!({
      requestId: "cl-1",
      tabId: 7,
      method: "POST",
      type: "xmlhttprequest",
      url: "https://www.clarity.ms/collect",
    });
    listeners["beforeRequest"]!({
      requestId: "fb-1",
      tabId: 7,
      method: "GET",
      type: "image",
      url: "https://www.facebook.com/tr/?id=12345&ev=PageView",
    });

    const snap = await getSnapshot();
    const clarityReq = snap.snapshot?.requests.find((r) => r.platform === "clarity");
    expect(clarityReq?.consent).toMatchObject({
      protocol: "Clarity Consent v2",
      overall: "partial",
    });

    const metaReq = snap.snapshot?.requests.find((r) => r.platform === "meta");
    expect(metaReq?.consent).toBeUndefined();
  });
});
