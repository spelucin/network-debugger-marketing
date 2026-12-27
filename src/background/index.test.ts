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
    onActivated: { addListener: () => undefined },
    onUpdated: { addListener: (fn: Listener) => (listeners.tabUpdated = fn) },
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
});
