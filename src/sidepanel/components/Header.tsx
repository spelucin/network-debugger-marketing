import { Ban, Info, RotateCw, Settings } from "lucide-react";
import type { DetectedPlatform, MarketingRequest } from "../../core/types";
import { ExportMenu } from "./ExportMenu";

interface Props {
  requests: MarketingRequest[];
  exportRequests: MarketingRequest[];
  detectedPlatforms?: DetectedPlatform[];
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
  onExportFeedback?: (message: string) => void;
}

export function Header({
  requests,
  exportRequests,
  detectedPlatforms,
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
  onExportFeedback,
}: Props) {
  const count = requests.length;
  const hasFilters = filteredCount !== undefined;
  const isFiltered = filteredCount !== undefined && filteredCount !== count;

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

        <ExportMenu
          requests={exportRequests}
          scope={hasFilters ? "filtered" : "tab"}
          totalTabCount={count}
          detectedPlatforms={detectedPlatforms}
          onFeedback={onExportFeedback}
        />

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
