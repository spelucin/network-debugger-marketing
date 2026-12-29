import { Circle, Radio, RotateCw } from "lucide-react";
import type { DetectedPlatform } from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { PlatformIcon } from "./PlatformIcon";

interface Props {
  captureEnabled: boolean;
  preserveLog: boolean;
  detectedPlatforms?: DetectedPlatform[];
  onStart: () => void;
  onReload: () => void;
}

export function EmptyState({
  captureEnabled,
  preserveLog,
  detectedPlatforms = [],
  onStart,
  onReload,
}: Props) {
  if (!captureEnabled) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <Circle size={20} />
        </div>
        <div className="empty-title">Recording stopped</div>
        <div className="empty-desc">
          Click Record (●) in the toolbar or press Ctrl+E to capture network
          requests on this tab.
        </div>
        <button type="button" className="empty-action" onClick={onStart}>
          <span className="record-dot-inline" />
          Record network log
        </button>
      </div>
    );
  }

  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Radio size={22} />
      </div>
      <div className="empty-title">Recording network activity…</div>
      <div className="empty-desc">
        Perform a request or reload the page to record activity from page load.
        {preserveLog ? " Preserve log is active across navigations." : ""}
      </div>

      {detectedPlatforms.length > 0 && (
        <div className="detected-strip" aria-label="Detected tags on this page">
          <div className="detected-label">Detected on this page</div>
          <div className="detected-chips">
            {detectedPlatforms.map((d) => (
              <span key={d.platform} className="detected-chip">
                <PlatformIcon platform={d.platform} size={13} />
                <span>{PLATFORM_INFO[d.platform].shortLabel}</span>
                {d.scriptIds[0] && (
                  <span className="detected-chip-id num">{d.scriptIds[0]}</span>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      <button type="button" className="empty-action" onClick={onReload}>
        <RotateCw size={12} />
        Reload page
      </button>
    </div>
  );
}
