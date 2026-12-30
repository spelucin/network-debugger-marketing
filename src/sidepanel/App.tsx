import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useCapture } from "./hooks/useCapture";
import { Header } from "./components/Header";
import { FilterBar } from "./components/FilterBar";
import { RequestList, type ListView } from "./components/RequestList";
import { Detail } from "./components/Detail";
import { SettingsOverlay } from "./components/SettingsOverlay";
import { AboutOverlay } from "./components/AboutOverlay";
import { EmptyState } from "./components/EmptyState";
import { StatsFooter } from "./components/StatsFooter";
import {
  DEFAULT_FILTERS,
  filterByTab,
  filterRequests,
  groupByPlatform,
  hasActiveFilters,
  type FilterState,
} from "./lib/filters";

export function App() {
  const {
    requests,
    settings,
    stats,
    captureEnabled,
    preserveLog,
    activeTabId,
    ready,
    setCapturing,
    setPreserveLog,
    updateSettings,
    clear,
    clearTab,
  } = useCapture();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [showSettings, setShowSettings] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const listScrollTopRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const exportNoticeTimerRef = useRef<number | null>(null);

  const handleExportFeedback = useCallback((message: string) => {
    setExportNotice(message);
    if (exportNoticeTimerRef.current !== null) {
      window.clearTimeout(exportNoticeTimerRef.current);
    }
    exportNoticeTimerRef.current = window.setTimeout(() => {
      setExportNotice(null);
      exportNoticeTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (exportNoticeTimerRef.current !== null) {
        window.clearTimeout(exportNoticeTimerRef.current);
      }
    };
  }, []);

  // Track the active tab's page loads: while a navigation is in flight and
  // nothing has been captured yet, the panel shows an intermediate loading
  // state instead of flashing the onboarding empty state.
  useEffect(() => {
    if (activeTabId === undefined) return;
    const onUpdated = (tabId: number, info: chrome.tabs.TabChangeInfo) => {
      if (tabId !== activeTabId) return;
      if (info.status === "loading") setNavigating(true);
      else if (info.status === "complete") setNavigating(false);
    };
    try {
      chrome.tabs.onUpdated.addListener(onUpdated);
    } catch {
      // tabs API unavailable in some contexts; loading state is cosmetic.
    }
    return () => {
      try {
        chrome.tabs.onUpdated.removeListener(onUpdated);
      } catch {
        // ignore
      }
    };
  }, [activeTabId]);

  // Each tab maintains its own independent network log, matching Chrome DevTools Network.
  const visibleRequests = useMemo(
    () => filterByTab(requests, activeTabId),
    [requests, activeTabId]
  );

  // Mid-navigation with nothing captured yet: when Preserve log is off and the
  // tab just cleared for reload, show the loading state instead of onboarding.
  const showNavigating =
    captureEnabled && !preserveLog && navigating && visibleRequests.length === 0;

  // Theme: manual override or follow the system.
  useEffect(() => {
    const apply = () => {
      const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const dark =
        settings.theme === "dark" ||
        (settings.theme === "system" && systemDark);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [settings.theme]);

  const filtered = useMemo(
    () => filterRequests(visibleRequests, filters),
    [visibleRequests, filters]
  );

  const orderedRequests = useMemo(() => {
    if (settings.listView === "history") return filtered;
    return groupByPlatform(filtered).flatMap((g) => g.requests);
  }, [filtered, settings.listView]);

  const selectedIndex = useMemo(
    () => (selectedId ? orderedRequests.findIndex((r) => r.id === selectedId) : -1),
    [orderedRequests, selectedId]
  );

  const navigateDetail = useCallback(
    (delta: -1 | 1) => {
      if (selectedIndex < 0) return;
      const target = orderedRequests[selectedIndex + delta];
      if (target) setSelectedId(target.id);
    },
    [orderedRequests, selectedIndex]
  );

  const selected = useMemo(
    () => requests.find((r) => r.id === selectedId) ?? null,
    [requests, selectedId]
  );

  const handleClear = useCallback(() => {
    setSelectedId(null);
    listScrollTopRef.current = 0;
    if (activeTabId !== undefined) {
      clearTab(activeTabId);
    } else {
      clear();
    }
  }, [activeTabId, clear, clearTab]);

  // Global keyboard shortcuts matching Chrome DevTools Network:
  // Ctrl/Cmd+E toggles recording, Ctrl+L / Cmd+K clears current tab log,
  // Escape closes overlays/detail, `/` focuses filter input.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setCapturing(!captureEnabled);
        return;
      }

      if (
        !isInput &&
        ((e.ctrlKey && e.key.toLowerCase() === "l") ||
          (e.metaKey && e.key.toLowerCase() === "k"))
      ) {
        e.preventDefault();
        handleClear();
        return;
      }

      if (e.key === "Escape") {
        if (showAbout) {
          e.preventDefault();
          setShowAbout(false);
        } else if (showSettings) {
          e.preventDefault();
          setShowSettings(false);
        } else if (selectedId) {
          e.preventDefault();
          setSelectedId(null);
        } else if (isInput) {
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if (e.key === "/" && !isInput && !showAbout && !showSettings && !selectedId) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showAbout, showSettings, selectedId, captureEnabled, setCapturing, handleClear]);

  // Close the detail view if the user switched to another tab.
  useEffect(() => {
    if (selectedId && selected && selected.tabId !== undefined && activeTabId !== undefined) {
      if (selected.tabId !== activeTabId) setSelectedId(null);
    }
  }, [selectedId, selected, activeTabId]);

  const reloadActiveTab = useCallback(() => {
    if (activeTabId !== undefined) {
      void chrome.tabs?.reload(activeTabId).catch(() => undefined);
    }
  }, [activeTabId]);

  const handleRefreshTab = useCallback(() => {
    if (activeTabId !== undefined && !preserveLog) {
      setSelectedId(null);
      clearTab(activeTabId);
    }
    reloadActiveTab();
  }, [activeTabId, preserveLog, clearTab, reloadActiveTab]);

  // First paint while the worker hydrates: a skeleton shaped like the list,
  // so the panel never flashes an empty state that isn't real.
  if (!ready) {
    return (
      <div className="app">
        <div className="skeleton-header">
          <span className="skeleton-line" style={{ width: 96 }} />
          <span className="skeleton-line" style={{ width: 56 }} />
        </div>
        <div className="skeleton-list" aria-label="Loading captured requests">
          {Array.from({ length: 9 }, (_, i) => (
            <div key={i} className="skeleton-row" style={{ animationDelay: `${i * 70}ms` }}>
              <span className="skeleton-badge" />
              <span className="skeleton-lines">
                <span className="skeleton-line" style={{ width: `${62 - (i % 3) * 9}%` }} />
                <span className="skeleton-line thin" style={{ width: `${40 + (i % 4) * 8}%` }} />
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <Header
        requests={visibleRequests}
        exportRequests={orderedRequests}
        detectedPlatforms={stats.platforms}
        filteredCount={hasActiveFilters(filters) ? filtered.length : undefined}
        captureEnabled={captureEnabled}
        preserveLog={preserveLog}
        onToggleCapture={() => setCapturing(!captureEnabled)}
        onTogglePreserveLog={setPreserveLog}
        onClear={handleClear}
        onOpenSettings={() => setShowSettings(true)}
        onOpenAbout={() => setShowAbout(true)}
        onRefreshTab={handleRefreshTab}
        onExportFeedback={handleExportFeedback}
        activeTabId={activeTabId}
      />

      {!selected ? (
        <>
          <FilterBar
            filters={filters}
            requests={visibleRequests}
            searchInputRef={searchInputRef}
            onFiltersChange={setFilters}
            view={settings.listView}
            onViewChange={(view: ListView) => updateSettings({ listView: view })}
          />
          {showNavigating ? (
            <NavigatingState />
          ) : visibleRequests.length === 0 ? (
            <EmptyState
              captureEnabled={captureEnabled}
              preserveLog={preserveLog}
              detectedPlatforms={stats.platforms}
              onStart={() => setCapturing(true)}
              onReload={handleRefreshTab}
            />
          ) : (
            <>
              <RequestList
                requests={filtered}
                view={settings.listView}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onResetFilters={
                  hasActiveFilters(filters)
                    ? () => setFilters(DEFAULT_FILTERS)
                    : undefined
                }
                initialScrollTop={listScrollTopRef.current}
                onScrollTopChange={(top) => {
                  listScrollTopRef.current = top;
                }}
              />
              <StatsFooter
                perf={stats.perf}
                gateway={stats.gateway}
                serverSide={stats.serverSide}
              />
            </>
          )}
        </>
      ) : (
        <Detail
          request={selected}
          onBack={() => setSelectedId(null)}
          hasPrev={selectedIndex > 0}
          hasNext={selectedIndex >= 0 && selectedIndex < orderedRequests.length - 1}
          onNavigate={navigateDetail}
          onExportFeedback={handleExportFeedback}
        />
      )}

      {exportNotice && (
        <div className="export-toast" role="status" aria-live="polite">
          <Check size={13} className="export-toast-icon" />
          <span className="export-toast-text">{exportNotice}</span>
        </div>
      )}

      {showSettings && (
        <SettingsOverlay
          settings={settings}
          onUpdate={updateSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showAbout && <AboutOverlay onClose={() => setShowAbout(false)} />}
    </div>
  );
}
/** Intermediate state while the active tab loads and capture-only mode has
 * just wiped the view: shimmer rows hint at the list that may arrive. */
function NavigatingState() {
  return (
    <div className="navigating-state" aria-live="polite" aria-label="Page loading">
      <div className="navigating-caption">
        <span className="navigating-dot" />
        Waiting for requests from this page…
      </div>
      <div className="navigating-rows">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="skeleton-row" style={{ animationDelay: `${i * 70}ms` }}>
            <span className="skeleton-badge" />
            <span className="skeleton-lines">
              <span className="skeleton-line" style={{ width: `${58 - (i % 3) * 8}%` }} />
              <span className="skeleton-line thin" style={{ width: `${36 + (i % 4) * 9}%` }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
