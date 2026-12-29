import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CaptureSettings,
  CaptureSnapshot,
  CaptureStats,
  MarketingRequest,
} from "../../core/types";
import { DEFAULT_SETTINGS, EMPTY_CAPTURE_STATS } from "../../core/types";
import { STORAGE_KEYS } from "../../shared/messages";

function send<M>(message: M): Promise<unknown> {
  return chrome.runtime.sendMessage(message).catch(() => undefined);
}

/**
 * Connects the side panel to the background capture service. Reads a snapshot
 * on mount and stays in sync through chrome.storage.onChanged.
 */
export function useCapture() {
  const [requests, setRequests] = useState<MarketingRequest[]>([]);
  const [settings, setSettings] = useState<CaptureSettings>(DEFAULT_SETTINGS);
  const [stats, setStats] = useState<CaptureStats>(EMPTY_CAPTURE_STATS);
  const [activeTabId, setActiveTabId] = useState<number | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const alive = useRef(true);

  // Detection chips / throughput counters live only in worker memory, so they
  // ride their own lightweight request instead of the persisted snapshot.
  const refreshStats = useCallback((tabId?: number) => {
    void send<{ type: "get-capture-stats"; tabId?: number }>({
      type: "get-capture-stats",
      ...(tabId !== undefined ? { tabId } : {}),
    }).then((res) => {
      if (!alive.current) return;
      const r = res as { ok: true; stats: CaptureStats } | undefined;
      if (r?.ok) setStats(r.stats);
    });
  }, []);

  useEffect(() => {
    alive.current = true;
    const pinnedTabId = (() => {
      if (typeof window === "undefined") return undefined;
      const raw = new URLSearchParams(window.location.search).get("tabId");
      const parsed = raw !== null ? Number(raw) : NaN;
      return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
    })();
    let currentTabId: number | undefined = pinnedTabId;
    let windowId: number | undefined;

    // Resolve the active tab of THIS side panel's window first (like DevTools
    // attached to its browser window), falling back to the worker's snapshot.
    const resolveLocalActiveTab = async (): Promise<number | undefined> => {
      if (pinnedTabId !== undefined) return pinnedTabId;
      try {
        const tabs = await chrome.tabs?.query({ active: true, currentWindow: true });
        const tab = tabs?.[0];
        if (tab?.id !== undefined) {
          windowId = tab.windowId;
          return tab.id;
        }
      } catch {
        // Ignore when chrome.tabs is unavailable.
      }
      return undefined;
    };

    void Promise.all([
      resolveLocalActiveTab(),
      send<{ type: "get-snapshot" }>({ type: "get-snapshot" }),
    ])
      .then(([localTabId, res]) => {
        if (!alive.current) return;
        const snapshot = res as
          | { ok: true; snapshot: CaptureSnapshot; activeTabId?: number }
          | undefined;
        if (snapshot?.ok) {
          setRequests(snapshot.snapshot.requests);
          setSettings(snapshot.snapshot.settings);
          currentTabId =
            localTabId ?? snapshot.activeTabId ?? snapshot.snapshot.activeTabId;
          setActiveTabId(currentTabId);
        } else if (localTabId !== undefined) {
          currentTabId = localTabId;
          setActiveTabId(localTabId);
        }
      })
      .finally(() => {
        refreshStats(currentTabId);
        if (alive.current) setReady(true);
      });

    const onActivated = (info: chrome.tabs.TabActiveInfo) => {
      if (pinnedTabId !== undefined) return;
      if (windowId !== undefined && info.windowId !== windowId) return;
      currentTabId = info.tabId;
      setActiveTabId(info.tabId);
      refreshStats(info.tabId);
    };

    try {
      chrome.tabs?.onActivated?.addListener(onActivated);
    } catch {
      // Ignore in non-extension contexts.
    }

    const onChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string
    ) => {
      if (area !== "local" && area !== "session") return;
      const req = changes[STORAGE_KEYS.requests];
      if (req && Array.isArray(req.newValue)) {
        setRequests(req.newValue as MarketingRequest[]);
        refreshStats(currentTabId);
      }
      const st = changes[STORAGE_KEYS.settings];
      if (st) {
        setSettings({ ...DEFAULT_SETTINGS, ...(st.newValue as Partial<CaptureSettings>) });
        refreshStats(currentTabId);
      }
      const tab = changes[STORAGE_KEYS.activeTab];
      if (tab && pinnedTabId === undefined && windowId === undefined) {
        const nextTab = typeof tab.newValue === "number" ? tab.newValue : undefined;
        currentTabId = nextTab;
        setActiveTabId(nextTab);
        refreshStats(nextTab);
      }
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      alive.current = false;
      chrome.storage.onChanged.removeListener(onChange);
      try {
        chrome.tabs?.onActivated?.removeListener(onActivated);
      } catch {
        // Ignore.
      }
    };
  }, [refreshStats]);

  const setCapturing = useCallback((enabled: boolean) => {
    void send<{ type: "set-capture-enabled"; enabled: boolean }>({
      type: "set-capture-enabled",
      enabled,
    });
  }, []);

  const setPreserveLog = useCallback((preserveLog: boolean) => {
    void send<{ type: "set-preserve-log"; preserveLog: boolean }>({
      type: "set-preserve-log",
      preserveLog,
    });
  }, []);

  const updateSettings = useCallback((patch: Partial<CaptureSettings>) => {
    void send<{ type: "set-settings"; settings: Partial<CaptureSettings> }>({
      type: "set-settings",
      settings: patch,
    });
  }, []);

  const clear = useCallback(() => {
    void send<{ type: "clear-capture" }>({ type: "clear-capture" });
  }, []);

  const clearTab = useCallback((tabId: number) => {
    void send<{ type: "clear-tab"; tabId: number }>({ type: "clear-tab", tabId });
  }, []);

  return {
    requests,
    settings,
    stats,
    captureEnabled: settings.captureEnabled,
    preserveLog: settings.preserveLog,
    activeTabId,
    ready,
    setCapturing,
    setPreserveLog,
    updateSettings,
    clear,
    clearTab,
  };
}