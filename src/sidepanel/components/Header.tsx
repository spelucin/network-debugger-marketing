import { useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  Download,
  Info,
  RotateCw,
  Settings,
  FileJson,
  FileSpreadsheet,
} from "lucide-react";
import type { MarketingRequest } from "../../core/types";
import { buildCsvExport, buildJsonExport, downloadFile } from "../lib/export";

interface Props {
  requests: MarketingRequest[];
  filteredCount?: number;
  captureEnabled: boolean;
  preserveLog: boolean;
  activeTabId: number | undefined;
  onToggleCapture: () => void;
  onTogglePreserveLog: (preserveLog: boolean) => void;
  onClear: () => void;
  onOpenSettings: () => void;
  onOpenAbout: () => void;
  onRefreshTab: () => void;
}

export function Header({
  requests,
  filteredCount,
  captureEnabled,
  preserveLog,
  activeTabId,
  onToggleCapture,
  onTogglePreserveLog,
  onClear,
  onOpenSettings,
  onOpenAbout,
  onRefreshTab,
}: Props) {
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setExportOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [exportOpen]);

  const count = requests.length;
  const isFiltered = filteredCount !== undefined && filteredCount !== count;
  const stamp = useMemo(
    () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-"),
    []
  );

  const doExport = (kind: "json" | "csv") => {
    if (kind === "json") {
      downloadFile(
        `network-decoder-${stamp}.json`,
        buildJsonExport(requests),
        "application/json"
      );
    } else {
      downloadFile(
        `network-decoder-${stamp}.csv`,
        buildCsvExport(requests),
        "text/csv"
      );
    }
    setExportOpen(false);
  };

  return (
    <header className="app-header">
      <div className="header-left">
        <button
          type="button"
          className={`record-btn ${captureEnabled ? "recording" : "paused"}`}
          onClick={onToggleCapture}
          aria-pressed={captureEnabled}
          aria-label={
            captureEnabled
              ? "Stop recording network log"
              : "Record network log"
          }
          title={
            captureEnabled
              ? "Stop recording network log (Ctrl+E)"
              : "Record network log (Ctrl+E)"
          }
        >
          <span className="record-dot" />
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onClear}
          title="Clear network log (Ctrl+L)"
          aria-label="Clear network log"
        >
          <Ban size={14} />
        </button>

        <span className="toolbar-divider" aria-hidden="true" />

        <label
          className="preserve-log-toggle"
          title="Do not clear log on page reload / navigation"
        >
          <input
            type="checkbox"
            className="preserve-log-checkbox"
            checked={preserveLog}
            onChange={(e) => onTogglePreserveLog(e.target.checked)}
          />
          <span className="preserve-log-text">Preserve log</span>
        </label>

        <span
          className={`status-count num ${isFiltered ? "filtered" : ""}`}
          title={
            isFiltered
              ? `Showing ${filteredCount} of ${count} request${count === 1 ? "" : "s"} on this tab`
              : `${count} request${count === 1 ? "" : "s"} on this tab`
          }
        >
          {isFiltered ? `${filteredCount}/${count}` : count}
        </span>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={onRefreshTab}
          disabled={activeTabId === undefined}
          title="Reload page"
          aria-label="Reload current tab"
        >
          <RotateCw size={14} />
        </button>

        <div className="menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setExportOpen((v) => !v)}
            disabled={count === 0}
            title="Export network log"
            aria-label="Export network log"
            aria-expanded={exportOpen}
          >
            <Download size={14} />
          </button>
          {exportOpen && (
            <>
              <div className="menu-backdrop" onClick={() => setExportOpen(false)} />
              <div className="menu" role="menu">
                <div className="menu-label">Export tab log</div>
                <button type="button" role="menuitem" onClick={() => doExport("json")}>
                  <span className="menu-icon"><FileJson size={14} /></span>
                  JSON <span className="menu-hint">normalized</span>
                </button>
                <button type="button" role="menuitem" onClick={() => doExport("csv")}>
                  <span className="menu-icon"><FileSpreadsheet size={14} /></span>
                  CSV <span className="menu-hint">table</span>
                </button>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onOpenAbout}
          title="About Network Decoder"
          aria-label="About Network Decoder"
        >
          <Info size={14} />
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={14} />
        </button>
      </div>
    </header>
  );
}
